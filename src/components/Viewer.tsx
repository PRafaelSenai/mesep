import { useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, PLANOS_BUCKET } from "@/lib/supabaseClient";
import { toast } from "sonner";
import Brand from "./Brand";
import { sha256Hex, stampPdf, stampPdfDevolvido } from "@/lib/stamp";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface Plano {
  id: string;
  nome_arquivo: string;
  status: "pendente" | "aprovado" | "devolvido";
  storage_path: string;
  motivo_devolucao: string | null;
  aprovador_nome: string | null;
  aprovador_cargo: string | null;
  aprovado_em: string | null;
  hash_sha256: string | null;
}

function PdfCanvasViewer({ fileUrl }: { fileUrl: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: any = null;
    const renderTasks: any[] = [];

    const renderPdf = async () => {
      const container = containerRef.current;
      if (!container) return;
      container.innerHTML = "";
      setLoading(true);
      setError(null);

      try {
        const response = await fetch(fileUrl);
        if (!response.ok) throw new Error("Não foi possível carregar o PDF.");
        const buffer = await response.arrayBuffer();
        loadingTask = pdfjsLib.getDocument({ data: buffer });
        const pdf = await loadingTask.promise;

        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          if (cancelled) return;
          const page = await pdf.getPage(pageNumber);
          const baseViewport = page.getViewport({ scale: 1 });
          const scale = Math.min(1.45, Math.max(0.75, (container.clientWidth - 48) / baseViewport.width));
          const viewport = page.getViewport({ scale });
          const outputScale = window.devicePixelRatio || 1;

          const pageWrap = document.createElement("div");
          pageWrap.className = "mx-auto mb-5 w-fit bg-white shadow-sm ring-1 ring-gray-200";

          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width * outputScale);
          canvas.height = Math.floor(viewport.height * outputScale);
          canvas.style.width = `${viewport.width}px`;
          canvas.style.height = `${viewport.height}px`;

          pageWrap.appendChild(canvas);
          container.appendChild(pageWrap);

          const canvasContext = canvas.getContext("2d");
          if (!canvasContext) throw new Error("Não foi possível preparar a visualização do PDF.");
          const renderTask = page.render({
            canvasContext,
            viewport,
            transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
          });
          renderTasks.push(renderTask);
          await renderTask.promise;
        }

        if (!cancelled) setLoading(false);
      } catch (e: any) {
        if (!cancelled) {
          setError(e?.message ?? "Erro ao exibir o PDF.");
          setLoading(false);
        }
      }
    };

    renderPdf();

    return () => {
      cancelled = true;
      renderTasks.forEach((task) => task.cancel?.());
      loadingTask?.destroy?.();
      if (containerRef.current) containerRef.current.innerHTML = "";
    };
  }, [fileUrl]);

  return (
    <div className="relative h-[80vh] overflow-auto bg-gray-100 p-5">
      {loading && <div className="absolute inset-x-0 top-4 z-10 text-center text-sm text-gray-600">Carregando PDF…</div>}
      {error && <div className="p-8 text-center text-sm text-red-700">{error}</div>}
      <div ref={containerRef} />
    </div>
  );
}

export default function Viewer({
  planoId,
  session,
  onBack,
}: {
  planoId: string;
  session: Session;
  onBack: () => void;
}) {
  const [plano, setPlano] = useState<Plano | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [isPdf, setIsPdf] = useState(true);
  const [busy, setBusy] = useState(false);
  const [nome, setNome] = useState("");
  const [cargo, setCargo] = useState("");
  const [motivo, setMotivo] = useState("");
  const [reenviando, setReenviando] = useState(false);
  const [dataAprovacao, setDataAprovacao] = useState(() => {
    const hoje = new Date();
    return hoje.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
  });

  const load = async () => {
    const { data, error } = await supabase.from("planos_ensino").select("*").eq("id", planoId).single();
    if (error) return toast.error(error.message);
    setPlano(data as Plano);
    const pdfName = /\.pdf$/i.test(data.storage_path) || /\.pdf$/i.test(data.nome_arquivo);
    setIsPdf(pdfName);
    const { data: signed, error: sErr } = await supabase.storage
      .from(PLANOS_BUCKET)
      .createSignedUrl(data.storage_path, 86400); // 24h
    if (sErr) return toast.error(sErr.message);
    try {
      const res = await fetch(signed.signedUrl);
      if (!res.ok) {
        // Arquivo não encontrado no storage — limpa URL para mostrar mensagem amigável
        setFileUrl(null);
        toast.error("Arquivo não encontrado no storage. Tente reenviar o PDF.");
        return;
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(
        new Blob([blob], { type: pdfName ? "application/pdf" : blob.type })
      );
      setFileUrl(blobUrl);
    } catch {
      setFileUrl(signed.signedUrl);
    }
  };

  useEffect(() => {
    return () => {
      if (fileUrl?.startsWith("blob:")) URL.revokeObjectURL(fileUrl);
    };
  }, [fileUrl]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planoId]);

  const aprovar = async () => {
    if (!plano || !fileUrl) return;
    if (!nome.trim() || !cargo.trim()) return toast.error("Informe nome e cargo");
    if (!dataAprovacao.trim()) return toast.error("Informe a data de aprovação");
    if (!isPdf) return toast.error("O arquivo precisa ser PDF para receber o carimbo.");
    setBusy(true);
    try {
      const res = await fetch(fileUrl);
      const buf = await res.arrayBuffer();
      const hash = await sha256Hex(buf);

      // Extrai posições dos campos "DD/MM" na tabela do PDF para preenchê-los com a data real
      const datePositions: Array<{ pageIndex: number; x: number; y: number; width: number }> = [];
      try {
        const scanTask = pdfjsLib.getDocument({ data: buf.slice(0) });
        const scanPdf = await scanTask.promise;
        for (let pageNum = 1; pageNum <= scanPdf.numPages; pageNum++) {
          const page = await scanPdf.getPage(pageNum);
          const textContent = await page.getTextContent();
          for (const item of textContent.items) {
            if ("str" in item && /DD\/MM/i.test(item.str)) {
              datePositions.push({
                pageIndex: pageNum - 1,
                x: item.transform[4],
                y: item.transform[5],
                width: (item as any).width ?? 60,
              });
            }
          }
        }
        scanTask.destroy?.();
      } catch {
        // Se a extração falhar, o carimbo de rodapé ainda funciona normalmente
      }

      const stamped = await stampPdf(buf, {
        nome,
        cargo,
        data: dataAprovacao.trim(),
        hashShort: hash.slice(0, 12),
        datePositions,
      });
      const stampedBlob = new Blob([stamped as BlobPart], { type: "application/pdf" });
      if (stampedBlob.size < 100) throw new Error("Falha ao gerar o PDF carimbado. Tente novamente.");
      const stampedPath = plano.storage_path.replace(/(-aprovado|-devolvido)?\.pdf$/i, "") + "-aprovado.pdf";
      const { error: upErr } = await supabase.storage
        .from(PLANOS_BUCKET)
        .upload(stampedPath, stampedBlob, {
          contentType: "application/pdf",
          upsert: true,
        });
      if (upErr) throw new Error(`Erro no upload: ${upErr.message}`);
      // Verifica se o arquivo realmente existe antes de atualizar o banco
      const { data: check } = await supabase.storage
        .from(PLANOS_BUCKET)
        .createSignedUrl(stampedPath, 60);
      if (!check?.signedUrl) throw new Error("Upload concluído mas arquivo não encontrado. Tente novamente.");
      const { error: updErr } = await supabase
        .from("planos_ensino")
        .update({
          status: "aprovado",
          storage_path: stampedPath,
          hash_sha256: hash,
          aprovador_nome: nome,
          aprovador_cargo: cargo,
          aprovado_em: new Date().toISOString(),
          motivo_devolucao: null,
        })
        .eq("id", plano.id);
      if (updErr) throw updErr;
      toast.success("Plano aprovado e carimbado no arquivo");
      load();
    } catch (e: any) {
      toast.error(e.message ?? "Erro ao aprovar");
    } finally {
      setBusy(false);
    }
  };

  const devolver = async () => {
    if (!plano || !fileUrl) return;
    if (!motivo.trim()) return toast.error("Informe o motivo");
    if (!isPdf) return toast.error("O arquivo precisa ser PDF para receber o carimbo.");
    setBusy(true);
    try {
      const res = await fetch(fileUrl);
      const buf = await res.arrayBuffer();
      const data = new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
      const stamped = await stampPdfDevolvido(buf, motivo, data);
      const stampedPath = plano.storage_path.replace(/\.pdf$/i, "") + "-devolvido.pdf";
      const { error: upErr } = await supabase.storage
        .from(PLANOS_BUCKET)
        .upload(stampedPath, new Blob([stamped as BlobPart], { type: "application/pdf" }), {
          contentType: "application/pdf",
          upsert: true,
        });
      if (upErr) throw upErr;
      const { error } = await supabase
        .from("planos_ensino")
        .update({ status: "devolvido", motivo_devolucao: motivo, storage_path: stampedPath })
        .eq("id", plano.id);
      if (error) throw error;
      toast.success("Plano devolvido e carimbado no arquivo");
      load();
    } catch (e: any) {
      toast.error(e.message ?? "Erro ao devolver");
    } finally {
      setBusy(false);
    }
  };

  const reenviar = async (file: File) => {
    if (!plano) return;
    if (!/\.pdf$/i.test(file.name)) return toast.error("Envie apenas arquivos PDF.");
    setReenviando(true);
    try {
      // Remove arquivos antigos (original e variantes carimbadas)
      const base = plano.storage_path.replace(/(-devolvido|-aprovado)?\.pdf$/i, "");
      await supabase.storage.from(PLANOS_BUCKET).remove([
        plano.storage_path,
        `${base}-aprovado.pdf`,
        `${base}-devolvido.pdf`,
      ]);
      // Faz upload do arquivo corrigido
      const newPath = `${session.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`;
      const { error: upErr } = await supabase.storage.from(PLANOS_BUCKET).upload(newPath, file, {
        contentType: "application/pdf",
        upsert: true,
      });
      if (upErr) throw upErr;
      // Atualiza o registro: novo caminho, status pendente, limpa devolução
      const { error: updErr } = await supabase
        .from("planos_ensino")
        .update({
          storage_path: newPath,
          nome_arquivo: file.name,
          status: "pendente",
          motivo_devolucao: null,
          hash_sha256: null,
          aprovador_nome: null,
          aprovador_cargo: null,
          aprovado_em: null,
        })
        .eq("id", plano.id);
      if (updErr) throw updErr;
      toast.success("Arquivo corrigido enviado! Status voltou para Pendente.");
      load();
    } catch (e: any) {
      toast.error(e.message ?? "Erro ao reenviar arquivo");
    } finally {
      setReenviando(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#f5f7fa]">
      <header className="bg-white border-b border-[#e5e7eb]">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button onClick={onBack} className="text-sm text-[#004990] font-semibold hover:underline">
              ← Voltar
            </button>
            <Brand />
          </div>
          <span className="text-sm text-gray-600">{session.user.email}</span>
        </div>
      </header>

      {!plano ? (
        <div className="p-10 text-center text-gray-500">Carregando…</div>
      ) : (
        <section className="max-w-7xl mx-auto px-6 py-6 grid lg:grid-cols-[1fr_340px] gap-6">
          <div className="bg-white border border-[#e5e7eb] rounded-lg overflow-hidden min-h-[70vh] relative">
            {fileUrl ? (
              isPdf ? (
                <PdfCanvasViewer fileUrl={fileUrl} />
              ) : (
                <div className="p-8 space-y-4">
                  <p className="text-gray-700">
                    Arquivo não-PDF detectado. Para aplicar carimbo no arquivo, reenvie em PDF.
                  </p>
                  <a
                    href={fileUrl}
                    className="inline-block bg-[#004990] text-white px-4 py-2 rounded font-semibold"
                    download={plano.nome_arquivo}
                  >
                    Baixar {plano.nome_arquivo}
                  </a>
                </div>
              )
            ) : (
              <div className="p-8 text-gray-500">Carregando arquivo…</div>
            )}
          </div>

          <aside className="space-y-4">
            <div className="bg-white border border-[#e5e7eb] rounded-lg p-5">
              <h3 className="font-bold text-[#004990] mb-2">{plano.nome_arquivo}</h3>
              <p className="text-xs text-gray-500 mb-1">Status: {plano.status.toUpperCase()}</p>
              {plano.aprovado_em && (
                <p className="text-xs text-gray-500">
                  Aprovado por {plano.aprovador_nome} ({plano.aprovador_cargo})
                </p>
              )}
              {plano.hash_sha256 && (
                <p className="text-xs text-gray-500 break-all mt-1">SHA-256: {plano.hash_sha256}</p>
              )}
              {plano.motivo_devolucao && (
                <p className="text-xs text-red-700 mt-2">
                  <strong>Motivo da devolução:</strong> {plano.motivo_devolucao}
                </p>
              )}
              {fileUrl && (
                <a
                  href={fileUrl}
                  download={plano.nome_arquivo}
                  className="mt-3 inline-block text-xs text-[#004990] font-semibold hover:underline"
                >
                  ⬇ Baixar arquivo atual
                </a>
              )}
            </div>

            {plano.status !== "aprovado" && (
              <div className="bg-white border border-[#e5e7eb] rounded-lg p-5 space-y-3">
                <h3 className="font-bold text-[#004990]">Aprovar com carimbo</h3>
                <input
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm"
                  placeholder="Seu nome"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                />
                <input
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm"
                  placeholder="Seu cargo"
                  value={cargo}
                  onChange={(e) => setCargo(e.target.value)}
                />
                <div>
                  <label className="block text-xs text-gray-500 mb-1 font-medium">Data que aparecerá no carimbo</label>
                  <input
                    className="w-full border border-gray-300 rounded px-3 py-2 text-sm"
                    placeholder="DD/MM/AAAA"
                    value={dataAprovacao}
                    onChange={(e) => setDataAprovacao(e.target.value)}
                  />
                </div>
                <button
                  disabled={busy || !isPdf || !nome.trim() || !cargo.trim() || !dataAprovacao.trim()}
                  onClick={aprovar}
                  className="w-full bg-[#004990] hover:bg-[#003a73] text-white font-semibold py-2 rounded disabled:opacity-60 disabled:cursor-not-allowed"
                  title={!isPdf ? "Disponível apenas para PDF" : ""}
                >
                  {busy ? "Processando…" : "Aprovar e carimbar"}
                </button>
                {!isPdf && <p className="text-xs text-gray-500">Carimbo disponível apenas para PDFs.</p>}
              </div>
            )}

            {plano.status !== "devolvido" && plano.status !== "aprovado" && (
              <div className="bg-white border border-[#e5e7eb] rounded-lg p-5 space-y-3">
                <h3 className="font-bold text-red-700">Devolver</h3>
                <textarea
                  className="w-full border border-gray-300 rounded px-3 py-2 text-sm"
                  rows={3}
                  placeholder="Motivo da devolução"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                />
                <button
                  disabled={busy || !isPdf || !motivo.trim()}
                  onClick={devolver}
                  className="w-full bg-red-600 hover:bg-red-700 text-white font-semibold py-2 rounded disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {busy ? "Processando…" : "Devolver e carimbar"}
                </button>
              </div>
            )}

            {plano.status === "devolvido" && (
              <div className="bg-orange-50 border border-orange-200 rounded-lg p-5 space-y-3">
                <h3 className="font-bold text-orange-700">📤 Reenviar arquivo corrigido</h3>
                <p className="text-xs text-orange-600">
                  Envie a versão corrigida do PDF. O status voltará para <strong>Pendente</strong> e o motivo de devolução será removido.
                </p>
                <label className="block cursor-pointer">
                  <span className="w-full inline-block text-center bg-orange-500 hover:bg-orange-600 text-white font-semibold py-2 rounded transition-colors">
                    {reenviando ? "Enviando…" : "Selecionar PDF corrigido"}
                  </span>
                  <input
                    hidden
                    type="file"
                    accept="application/pdf,.pdf"
                    disabled={reenviando}
                    onChange={(e) => e.target.files?.[0] && reenviar(e.target.files[0])}
                  />
                </label>
              </div>
            )}
          </aside>
        </section>
      )}
    </main>
  );
}

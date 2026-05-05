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

  const load = async () => {
    const { data, error } = await supabase.from("planos_ensino").select("*").eq("id", planoId).single();
    if (error) return toast.error(error.message);
    setPlano(data as Plano);
    const pdfName = /\.pdf$/i.test(data.storage_path) || /\.pdf$/i.test(data.nome_arquivo);
    setIsPdf(pdfName);
    const { data: signed, error: sErr } = await supabase.storage
      .from(PLANOS_BUCKET)
      .createSignedUrl(data.storage_path, 3600);
    if (sErr) return toast.error(sErr.message);
    // Baixa e cria blob URL para evitar bloqueio do Chrome em iframe cross-origin
    try {
      const res = await fetch(signed.signedUrl);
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
    if (!isPdf) return toast.error("O arquivo precisa ser PDF para receber o carimbo.");
    setBusy(true);
    try {
      const res = await fetch(fileUrl);
      const buf = await res.arrayBuffer();
      const hash = await sha256Hex(buf);
      const data = new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
      const stamped = await stampPdf(buf, { nome, cargo, data, hashShort: hash.slice(0, 12) });
      const stampedPath = plano.storage_path.replace(/\.pdf$/i, "") + "-aprovado.pdf";
      const { error: upErr } = await supabase.storage
        .from(PLANOS_BUCKET)
        .upload(stampedPath, new Blob([stamped as BlobPart], { type: "application/pdf" }), {
          contentType: "application/pdf",
          upsert: true,
        });
      if (upErr) throw upErr;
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
                <button
                  disabled={busy || !isPdf || !nome.trim() || !cargo.trim()}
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
          </aside>
        </section>
      )}
    </main>
  );
}

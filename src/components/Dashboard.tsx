import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase, PLANOS_BUCKET } from "@/lib/supabaseClient";
import { toast } from "sonner";
import Brand from "./Brand";

interface Plano {
  id: string;
  nome_arquivo: string;
  status: "pendente" | "aprovado" | "devolvido";
  created_at: string;
  motivo_devolucao: string | null;
  storage_path: string;
}

export default function Dashboard({ session, onOpen }: { session: Session; onOpen: (id: string) => void }) {
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("planos_ensino")
      .select("*")
      .order("created_at", { ascending: false });
    setLoading(false);
    if (error) return toast.error(error.message);
    setPlanos((data ?? []) as Plano[]);
  };

  useEffect(() => {
    load();
    const ch = supabase
      .channel("planos-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "planos_ensino" }, () => load())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, []);

  const onDelete = async (p: Plano) => {
    if (!confirm(`Excluir "${p.nome_arquivo}"? Esta ação não pode ser desfeita.`)) return;
    // Tenta remover o arquivo principal e possíveis variantes carimbadas
    const base = p.storage_path.replace(/\.pdf$/i, "");
    const variants = [p.storage_path, `${base}-aprovado.pdf`, `${base}-devolvido.pdf`];
    const { error: stErr } = await supabase.storage.from(PLANOS_BUCKET).remove(variants);
    if (stErr) console.warn("storage remove:", stErr.message);
    const { error: dbErr } = await supabase.from("planos_ensino").delete().eq("id", p.id);
    if (dbErr) return toast.error(dbErr.message);
    toast.success("Plano excluído");
    load();
  };

  const stats = {
    total: planos.length,
    pendentes: planos.filter((p) => p.status === "pendente").length,
    aprovados: planos.filter((p) => p.status === "aprovado").length,
    devolvidos: planos.filter((p) => p.status === "devolvido").length,
  };

  const onUpload = async (file: File) => {
    if (!file) return;
    const ok = /\.pdf$/i.test(file.name);
    if (!ok) return toast.error("Envie apenas arquivos PDF (para que o carimbo seja aplicado no próprio arquivo).");
    setUploading(true);
    const ext = file.name.split(".").pop();
    const path = `${session.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error: upErr } = await supabase.storage.from(PLANOS_BUCKET).upload(path, file, {
      contentType: file.type || undefined,
    });
    if (upErr) {
      setUploading(false);
      return toast.error(upErr.message);
    }
    const { error: insErr } = await supabase.from("planos_ensino").insert({
      nome_arquivo: file.name,
      storage_path: path,
      status: "pendente",
      uploaded_by: session.user.id,
    });
    setUploading(false);
    if (insErr) return toast.error(insErr.message);
    toast.success("Plano enviado");
    load();
  };

  const logout = async () => {
    await supabase.auth.signOut();
  };

  const badge = (s: Plano["status"]) => {
    const map = {
      pendente: "bg-yellow-100 text-yellow-800 border-yellow-300",
      aprovado: "bg-green-100 text-green-800 border-green-300",
      devolvido: "bg-red-100 text-red-800 border-red-300",
    };
    return <span className={`text-xs px-2 py-0.5 rounded border font-semibold ${map[s]}`}>{s.toUpperCase()}</span>;
  };

  return (
    <main className="min-h-screen bg-[#f5f7fa]">
      <header className="bg-white border-b border-[#e5e7eb]">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between">
          <Brand />
          <div className="flex items-center gap-4">
            <span className="text-sm text-gray-600">{session.user.email}</span>
            <button
              onClick={logout}
              className="text-sm bg-white border border-gray-300 hover:bg-gray-50 rounded px-3 py-1.5"
            >
              Sair
            </button>
          </div>
        </div>
      </header>

      <section className="max-w-6xl mx-auto px-6 py-8 space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: "Total", value: stats.total, color: "text-[#004990]", bg: "bg-white" },
            { label: "Pendentes", value: stats.pendentes, color: "text-yellow-700", bg: "bg-yellow-50" },
            { label: "Aprovados", value: stats.aprovados, color: "text-green-700", bg: "bg-green-50" },
            { label: "Devolvidos", value: stats.devolvidos, color: "text-red-700", bg: "bg-red-50" },
          ].map((s) => (
            <div key={s.label} className={`${s.bg} border border-[#e5e7eb] rounded-lg p-4`}>
              <div className="text-xs uppercase text-gray-500 font-semibold tracking-wide">{s.label}</div>
              <div className={`text-3xl font-bold mt-1 ${s.color}`}>{s.value}</div>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <span className="inline-block w-2 h-2 rounded-full bg-green-500 animate-pulse" />
          Atualização em tempo real ativa
        </div>

        <div className="bg-white border border-[#e5e7eb] rounded-lg p-6">
          <h2 className="text-lg font-bold text-[#004990] mb-1">Enviar Plano de Ensino</h2>
          <p className="text-sm text-gray-600 mb-4">Aceita apenas PDF (o carimbo será aplicado dentro do arquivo).</p>
          <label className="inline-flex items-center gap-3 cursor-pointer">
            <span className="bg-[#F5A623] hover:bg-[#dc9114] text-[#1a1a1a] font-semibold px-4 py-2 rounded">
              {uploading ? "Enviando…" : "Selecionar arquivo"}
            </span>
            <input
              hidden
              type="file"
              accept="application/pdf,.pdf"
              disabled={uploading}
              onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])}
            />
          </label>
        </div>

        <div className="bg-white border border-[#e5e7eb] rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-[#e5e7eb] flex justify-between items-center">
            <h2 className="text-lg font-bold text-[#004990]">Planos enviados</h2>
            <button onClick={load} className="text-sm text-[#004990] hover:underline">
              Atualizar
            </button>
          </div>
          {loading ? (
            <div className="p-8 text-center text-gray-500">Carregando…</div>
          ) : planos.length === 0 ? (
            <div className="p-8 text-center text-gray-500">Nenhum plano enviado ainda.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left">
                <tr>
                  <th className="px-6 py-3">Arquivo</th>
                  <th className="px-6 py-3">Data</th>
                  <th className="px-6 py-3">Status</th>
                  <th className="px-6 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {planos.map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="px-6 py-3 font-medium">{p.nome_arquivo}</td>
                    <td className="px-6 py-3 text-gray-600">{new Date(p.created_at).toLocaleString("pt-BR")}</td>
                    <td className="px-6 py-3">{badge(p.status)}</td>
                    <td className="px-6 py-3 text-right space-x-4">
                      <button onClick={() => onOpen(p.id)} className="text-[#004990] font-semibold hover:underline">
                        Abrir
                      </button>
                      <button onClick={() => onDelete(p)} className="text-red-600 font-semibold hover:underline">
                        Excluir
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </main>
  );
}

import { useEffect, useState } from "react";
import { supabase, supabaseConfigured } from "@/lib/supabaseClient";
import type { Session } from "@supabase/supabase-js";
import Login from "@/components/Login";
import Dashboard from "@/components/Dashboard";
import Viewer from "@/components/Viewer";
import { Toaster } from "sonner";

const Index = () => {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [planoId, setPlanoId] = useState<string | null>(null);

  useEffect(() => {
    document.title = "MESEP — Aprovação de Plano de Ensino | SENAI";
    if (!supabaseConfigured) {
      setReady(true);
      return;
    }
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  if (!supabaseConfigured) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6 bg-[#f5f7fa]">
        <div className="max-w-lg bg-white border border-[#e5e7eb] rounded-lg p-8 shadow-sm">
          <h1 className="text-2xl font-bold text-[#004990] mb-3">Configuração necessária</h1>
          <p className="text-sm text-gray-700 mb-4">
            Defina as variáveis de ambiente <code className="bg-gray-100 px-1 rounded">VITE_SUPABASE_URL</code> e{" "}
            <code className="bg-gray-100 px-1 rounded">VITE_SUPABASE_ANON_KEY</code> no projeto da Vercel
            (Settings → Environment Variables) e refaça o deploy.
          </p>
          <p className="text-xs text-gray-500">Veja o README.md para o SQL de criação do banco e do bucket.</p>
        </div>
      </main>
    );
  }

  if (!ready) return <main className="min-h-screen grid place-items-center text-[#004990]">Carregando…</main>;

  return (
    <>
      <Toaster richColors position="top-right" />
      {!session ? (
        <Login />
      ) : planoId ? (
        <Viewer planoId={planoId} session={session} onBack={() => setPlanoId(null)} />
      ) : (
        <Dashboard session={session} onOpen={setPlanoId} />
      )}
    </>
  );
};

export default Index;

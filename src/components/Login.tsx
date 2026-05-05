import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { toast } from "sonner";
import Brand from "./Brand";

export default function Login() {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password: senha });
    setLoading(false);
    if (error) toast.error(error.message);
    else toast.success("Login realizado");
  };

  return (
    <main className="min-h-screen grid place-items-center bg-[#f5f7fa] p-6">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md bg-white border border-[#e5e7eb] rounded-lg shadow-sm p-8 space-y-5"
      >
        <Brand />
        <h1 className="text-xl font-bold text-[#004990]">Aprovação de Plano de Ensino</h1>
        <p className="text-sm text-gray-600 -mt-3">Entre com seu e-mail institucional</p>

        <div>
          <label className="block text-sm font-medium mb-1">E-mail</label>
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="coordenador@sp.senai.br"
            className="w-full border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#004990]"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Senha</label>
          <input
            required
            type="password"
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className="w-full border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#004990]"
          />
        </div>

        <button
          disabled={loading}
          className="w-full bg-[#004990] hover:bg-[#003a73] text-white font-semibold py-2.5 rounded transition-colors disabled:opacity-60"
        >
          {loading ? "Entrando…" : "Entrar"}
        </button>
        <p className="text-xs text-gray-500 text-center">SENAI · MESEP</p>
      </form>
    </main>
  );
}

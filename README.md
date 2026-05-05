# MESEP — Aprovação de Plano de Ensino (SENAI)

App React + Vite pronto para deploy na **Vercel**, usando seu próprio Supabase.

## 1. Variáveis de ambiente (Vercel → Settings → Environment Variables)

```
VITE_SUPABASE_URL=https://<seu-projeto>.supabase.co
VITE_SUPABASE_ANON_KEY=<sua-anon-key>
```

Para rodar local, crie `.env.local` na raiz com as mesmas variáveis.

## 2. SQL — rode no SQL Editor do Supabase

```sql
-- Tabela
create table public.planos_ensino (
  id uuid primary key default gen_random_uuid(),
  nome_arquivo text not null,
  storage_path text not null,
  status text not null default 'pendente' check (status in ('pendente','aprovado','devolvido')),
  motivo_devolucao text,
  aprovador_nome text,
  aprovador_cargo text,
  aprovado_em timestamptz,
  hash_sha256 text,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.planos_ensino enable row level security;

create policy "auth read" on public.planos_ensino
  for select to authenticated using (true);
create policy "auth insert own" on public.planos_ensino
  for insert to authenticated with check (uploaded_by = auth.uid());
create policy "auth update" on public.planos_ensino
  for update to authenticated using (true) with check (true);

-- Bucket de storage (privado)
insert into storage.buckets (id, name, public) values ('planos','planos', false)
on conflict (id) do nothing;

create policy "planos read auth" on storage.objects
  for select to authenticated using (bucket_id = 'planos');
create policy "planos insert auth" on storage.objects
  for insert to authenticated with check (bucket_id = 'planos');
create policy "planos update auth" on storage.objects
  for update to authenticated using (bucket_id = 'planos');
```

## 3. Deploy na Vercel

1. Suba este repo no GitHub.
2. Em vercel.com → New Project → importe o repo.
3. Framework: **Vite**. Build: `npm run build`. Output: `dist`.
4. Adicione as duas variáveis de ambiente acima.
5. Deploy.

## 4. Funcionalidades

- Login com e-mail/senha (Supabase Auth).
- Upload de PDF/Word para bucket privado `planos`.
- Listagem com status (pendente / aprovado / devolvido).
- Visualização inline de PDF (Word fica disponível para download).
- **Aprovação**: gera SHA-256 do PDF e carimba TODAS as páginas com texto vertical, semi-transparente, em verde escuro `#27500A`, contendo nome, cargo, data e SHA. Salva o PDF carimbado no bucket.
- **Devolução**: marca status, registra motivo e exibe carimbo vermelho "DEVOLVIDO".
- Sessão persistente (`onAuthStateChange`).
- Toasts de sucesso/erro (sonner).

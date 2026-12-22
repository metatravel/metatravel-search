# Modelos de e-mail do Supabase Auth

Estes arquivos são a fonte dos e-mails que o Supabase envia para as contas do
Buscador. O Supabase não lê esta pasta: o conteúdo é colado no painel, em
Authentication → Emails → Templates. Ao mudar um modelo, mude aqui e no painel.

| Modelo no painel | Arquivo | Assunto |
|---|---|---|
| Confirm sign up | `confirmar-cadastro.html` | Confirme seu e-mail no MetaTravel Buscador |
| Reset password | `redefinir-senha.html` | Redefina sua senha do MetaTravel Buscador |
| Invite user | `convite.html` | Seu acesso ao MetaTravel Buscador |

- O logo vem de `public/email/logo-buscador.png`, publicado em
  `https://busca.metatravel.com.br/email/logo-buscador.png` (PNG porque o
  Outlook não mostra WebP).
- O envio sai pela Resend (SMTP próprio). Sem SMTP próprio, o Supabase só entrega
  para membros da equipe do projeto e no máximo 2 e-mails por hora.
- O projeto Supabase é o mesmo do portal; hoje só o Buscador usa o login dele,
  então estes modelos só afetam o Buscador.

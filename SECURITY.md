# Segurança e Transparência — Consulta SIGAA

O **Consulta SIGAA** é um projeto independente e de código aberto criado para facilitar a consulta de horários, frequências, notas e calendário do SIGAA (UFCI / CEFET-MG). Não possui vínculo institucional oficial com a UFCI/CEFET-MG.

## Como seus dados são protegidos

- **Criptografia em trânsito (HTTPS/TLS):** toda comunicação entre seu navegador, o servidor da aplicação e o SIGAA oficial ocorre via HTTPS.
- **Sem senha no navegador:** sua senha nunca é salva em `localStorage`, `sessionStorage` ou cookies legíveis por JavaScript.
- **Sessões opacas e criptografadas:** quando você marca *"Manter logado"*, a sessão é armazenada criptografada no servidor (SQLite com permissão restrita `0600`) e vinculada a um cookie `HttpOnly` protegido por CSRF. Ao clicar em **Sair**, a sessão é revogada imediatamente.
- **Isolamento no servidor:** o serviço roda sob usuário dedicado sem privilégios (`NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome`), sem exposição de `.env`, bancos de dados ou chaves.
- **Proteções HTTP:** cabeçalhos CSP, HSTS, proteção contra MIME sniffing, rate limiting e validação de origem/CSRF.

## Como auditar o aplicativo por conta própria

Qualquer pessoa pode verificar o código e conferir o que está rodando em produção:

1. **Verifique a release ativa no servidor:**
   Acesse `https://ak4ai-sigaa.duckdns.org/api/health` no navegador (ou via `curl`). A resposta retorna `status`, a identificação da `release` ativa e os links oficiais dos repositórios.
2. **Inspecione o código-fonte público:**
   - **Frontend:** https://github.com/Ak4ai/Sigaa-API-webapp
   - **Backend:** https://github.com/Ak4ai/sigaa-api-backend
   - **Script de deploy:** confira `deploy.sh` no repositório do backend para ver como cada release limpa é construída e validada.
3. **Conferência no navegador (DevTools):**
   Abra o DevTools (`F12`) na aba **Network** ao usar o site:
   - Confira que as requisições vão apenas para `https://ak4ai-sigaa.duckdns.org/api/...`.
   - Confira na aba **Application → Storage** que sua senha nunca aparece salva localmente.

## Como reportar uma vulnerabilidade

Se você encontrar qualquer falha de segurança ou comportamento inesperado, abra uma Issue descrevendo o cenário (sem incluir credenciais reais ou dados pessoais de terceiros) ou entre em contato diretamente pelo GitHub em `https://github.com/Ak4ai`.

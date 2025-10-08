Sequência Banal — Patch para SQLite Remoto (Turso/LibSQL)
=========================================================

Passos:
1) Criar DB na Turso (uma vez)
   - turso db create sequencia-banal
   - turso db show sequencia-banal --url
   - turso db tokens create sequencia-banal
   Guarda a URL (libsql://...) e o token.

2) Render → Settings → Environment
   - TURSO_DATABASE_URL = libsql://<tua-db>.turso.io
   - TURSO_AUTH_TOKEN   = <token>
   - ADMIN_TOKEN        = Geforce2gb. (ou outro)
   - (Opcional) SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM, EMAIL_TO

3) Render → Build/Start
   - Build command: npm install
   - Start command: npm start

4) Testar
   - GET /
   - POST /collaborators (x-admin-token)
   - POST /login
   - POST /registos
   - GET /registos?month=YYYY-MM (x-admin-token)
   - POST /tasks/daily-email (x-admin-token)

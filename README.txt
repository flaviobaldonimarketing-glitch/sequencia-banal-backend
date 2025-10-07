Sequência Banal — Backend (ETAPA 1)

Endpoints:
- GET /
- POST /collaborators  (ADMIN via header x-admin-token) -> {name, code, password}
- POST /login -> {code, password}
- POST /registos -> {collaborator_code, date, start_time, end_time, break_duration, deploys, collects, km_start, km_end, observations}
- GET /registos (ADMIN) -> filtros ?month=YYYY-MM&collaborator_code=COL001

Render:
 Build Command: npm install && npm run migrate
 Start Command: npm start
 Env: PORT=4000; DB_FILE=./data/sequencia.db; ADMIN_TOKEN=<teu_token>

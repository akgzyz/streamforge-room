# zyz

Sala de transmissão de tela e áudio no navegador e no Android. Uma pessoa compartilha a tela e a outra assiste ao vivo pelo link. O WebRTC conecta os participantes diretamente ou por um retransmissor TURN. O servidor de salas faz a sinalização e não armazena a mídia.

No Android, baixe o [instalador assinado](https://streamforge-room.onrender.com/zyz.apk) em Membros. Consulte o [guia do aplicativo](android/README.md) para compartilhar som interno, interromper a captura ou gerar outra versão. O servidor entrega o APK em fluxo a partir de `downloads/zyz-1.2.apk`.

## Rodar no computador

1. Instale o Node.js 18 ou mais novo.
2. `npm start` e abra `http://localhost:3000`.
3. **Criar nova sala**, copie o link e envie para a outra pessoa. A captura de tela exige HTTPS fora de `localhost`.

## Variáveis de ambiente

| Variável | Para quê |
| --- | --- |
| `PORT` | Porta do servidor (o Render define sozinho). |
| `TURN_URLS` | Um ou mais endereços TURN separados por vírgula, por exemplo `turn:turn.exemplo.com:3478,turns:turn.exemplo.com:5349`. |
| `TURN_USERNAME` / `TURN_CREDENTIAL` | Usuário e senha do TURN. Ficam só no servidor e chegam ao navegador por `GET /config`. |

Sem TURN, quem estiver em redes que bloqueiam conexão direta (4G de algumas operadoras, redes de empresa) pode não conseguir conectar. O app avisa "Não foi possível conectar" nesse caso.

## Testes

Para medir a transmissão local, use `node tests/measure.js 15 --limit` após instalar o Playwright indicado abaixo. Dois navegadores trocam uma animação e um tom sintéticos durante três intervalos de cinco segundos. No segundo intervalo, o emissor limita o vídeo a 80 kbit/s. Use `node tests/measure.js 300` para cinco minutos sem essa limitação. Esses ensaios não medem o desempenho do Android.

- `npm run lint` e `npm run build`: checagem de sintaxe.
- `npm test`: funções puras e servidor de sinalização (não precisa instalar nada).
- `npm run test:e2e`: duas pessoas em navegadores isolados (compartilhar, assistir, reconectar, gravar, celular, tela cheia...). Precisa de `npm i --no-save playwright-core` e de um Chrome ou Edge instalado (ou `ZYZ_CHROME=caminho/do/executavel`).

## Publicar no Render

`render.yaml` já configura o serviço (`npm install`, `npm start`, health check em `/healthz`). No Render: **New > Blueprint** e conecte o repositório. Depois configure as variáveis de TURN.

## Como funciona

- `server.js`: arquivos estáticos (somente a lista pública), `GET /signal` (SSE, entrada na sala), `POST /signal` (mensagens entre as duas pessoas, em ordem), `GET /config` (STUN/TURN), `GET /healthz`.
- `app.js`: interface, captura, mixer de áudio, gravação e WebRTC com negociação perfeita.
- `lib.js`: funções puras (código de sala, formatos, restrições de vídeo), usadas pelo navegador, pelo servidor e pelos testes.
- Limite atual: duas pessoas por sala, uma transmitindo por vez.

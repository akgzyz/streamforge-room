# zyz

App de transmissão de tela e áudio em uma sala compartilhável. O host captura a tela no navegador e envia o vídeo diretamente para um convidado via WebRTC; o servidor só faz a sinalização da conexão.

## Rodar no computador

1. Instale Node.js 18 ou mais recente.
2. Rode `npm start` nesta pasta.
3. Abra `http://localhost:3000`.
4. Clique em **Criar nova sala**, copie o convite e envie para outra pessoa.

## Publicar no Render

O arquivo `render.yaml` já deixa o serviço configurado. Crie um repositório no GitHub com o conteúdo desta pasta e, no Render, escolha **New > Blueprint** e conecte o repositório. O Render usará `npm install` no build e `npm start` para iniciar o servidor. Depois do deploy, use a URL HTTPS fornecida pelo Render; esse é o link que você poderá enviar para outras pessoas.

A captura de tela do navegador exige HTTPS fora de `localhost`.

## Como usar

O criador da sala inicia a captura e compartilha o link. A outra pessoa abre o link, informa o nome uma vez neste navegador e entra automaticamente como espectadora. O zyz solicita áudio do sistema em todas as capturas, mas a janela de seleção é nativa do navegador e exige que a fonte seja escolhida; o site não pode clicar nessa opção por segurança. O limite atual é uma pessoa transmitindo para uma pessoa assistindo.

O app prioriza 1080p/60 FPS, mantém a resolução durante a adaptação do WebRTC e reduz o bitrate quando necessário para diminuir travadas em redes móveis. Os controles do palco desaparecem após alguns segundos sem interação e voltam ao mover ou tocar no palco. Quem assiste pode pausar e retomar a visualização pelo botão **Parar de assistir**. A qualidade e o atraso ainda dependem da placa de vídeo, navegador, Wi-Fi e velocidade da internet; nenhum app consegue garantir atraso zero em todas as redes.

Em redes móveis ou redes corporativas que bloqueiam conexões diretas, configure um servidor TURN nas variáveis `TURN_URLS`, `TURN_USERNAME` e `TURN_CREDENTIAL` do Render. O zyz reconecta a sinalização automaticamente e refaz a negociação WebRTC quando a conexão cai.

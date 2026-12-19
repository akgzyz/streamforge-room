# zyz para Android

Cliente Android nativo para entrar na mesma sala do zyz web e compartilhar a tela usando a API `MediaProjection` do Android.

## Usar com um amigo

1. Crie uma sala no [site](https://streamforge-room.onrender.com/) e envie o convite junto com o arquivo `zyz.apk`. A sala tem dois lugares.
2. No Android 8 ou posterior, instale o APK e abra o zyz. Cole o link inteiro ou digite o código, informe o nome e toque em **Entrar na sala**. O nome fica salvo nesse aparelho.
3. Para assistir, inicie a transmissão pelo computador. Para inverter o sentido, encerre a transmissão do computador. No Android, se quiser som, marque **Áudio do dispositivo**, toque em **Compartilhar tela** e confirme as permissões. No computador, clique em **Ativar som** se o navegador iniciar o vídeo no mudo.
4. Toque em **Parar compartilhamento** ou no controle do Android para encerrar. **Sair da sala** desconecta o aparelho.

Na versão 1.2, o som começa desligado. O Android 10 ou superior pode enviar o som dos aplicativos que permitem captura. O Android exige a permissão RECORD_AUDIO para isso. O gravador de microfone do WebRTC está desligado. Android 8 e 9 transmitem só imagem.

Automática começa em 720p30 e Economia em 480p20. Alta começa em 1080p30. A proporção é preservada e o lado longo pode chegar a 2520 pixels. A cada dois segundos, o cliente considera carga térmica, uso do codificador e sinalização de congestionamento do WebRTC. São necessárias três amostras de pressão para reduzir e doze com folga para subir. Sem medições suficientes, não aumenta para 60 FPS. O compartilhamento não desenha prévia local. Pare pelo app, pela notificação ou pelo Android. Bloquear a tela encerra a sessão.

O nome identifica a pessoa na sala, sem autenticação. Trate o convite como privado. O aplicativo usa o servidor do site e consulta a configuração de STUN e TURN em /config.

## Gerar e testar

Use JDK 17, Gradle 8.9, SDK Android 35 e Node.js. O teste de integração usa o Chrome instalado e playwright-core do projeto. Para o Edge defina `$env:ZYZ_CHANNEL='msedge'` antes de executar os testes. Execute na pasta android com PowerShell 7 no Windows.

```powershell
gradle.bat testDebugUnitTest lintDebug assembleDebug
gradle.bat testReleaseUnitTest lintRelease assembleRelease
./sign-release.ps1 -BuildTools "$env:ANDROID_HOME/build-tools/35.0.0"
```

O APK de depuração usa o identificador separado com sufixo .test. Distribua somente `app/build/outputs/apk/release/zyz.apk`. A assinatura usa a chave em `%LOCALAPPDATA%\zyz-signing` e a senha protegida pela conta local do Windows. Preserve a chave e o acesso à senha para atualizações, sem incluí-los no repositório ou enviá-los a terceiros. Aumente versionCode a cada atualização. Um APK de depuração tem outra assinatura.

O teste browserHost verifica presença e oferta de vídeo no cliente Java com captura simulada no navegador, sem executar o Android. Em um aparelho, reproduza um vídeo local de 60 FPS com som, gire a tela, interrompa pelo controle nativo e verifique se imagem e áudio param. Repita em dados móveis com o computador no Wi-Fi.

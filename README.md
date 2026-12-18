# Index

Aplicação web da rede social Index. O estado desta branch usa Google Sheets e
Google Drive pelo Apps Script; a migração para Firebase está pausada.

Versão atual: **v2.1.6**, com envio de vídeos MP4 em blocos, até 200 MB e 2 minutos, e player nativo ligado ao endpoint de mídia do Drive.

## Pastas principais

- `assets/`: imagens e ícones estáticos do site.
- `gs/`: cópia versionada do backend Apps Script (`Code.gs`, `Posts.gs`,
  `Reviews.gs`, `Perfis.gs` e `Playlists.gs`).
- `vendor/`: dependências mantidas localmente para funcionar sem CDN.
- `docs/`: decisões e procedimento de preparação/publicação.

## Dados de conta

O e-mail pertence à aba `Usuarios`, na coluna `email`. O backend acrescenta essa
coluna ao fim da aba quando necessário, sem mover as colunas existentes. Novos
cadastros exigem e-mail; no primeiro login válido de uma conta antiga que ainda
não tenha e-mail na planilha, o backend solicita o endereço e o grava após
validar a senha. O cliente não usa Firebase nesta branch.

## Publicação

Consulte [histórico e detalhes da versão 2.1](docs/versao-2.1/README.md). Os
arquivos em `gs/` são uma cópia local e não atualizam o Apps Script
automaticamente. Para mudanças futuras, confirme o projeto conectado e
reconcilie as diferenças documentadas antes de sincronizar.

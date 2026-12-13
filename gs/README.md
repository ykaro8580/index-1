# Backend Google Apps Script

Os arquivos `.gs` desta pasta são a cópia versionada do backend usado com
Google Sheets e Drive. Eles não sincronizam com o editor do Apps Script ao
salvar.

Antes de sincronizar ou implantar:

1. Abra o projeto vinculado à planilha correta e confirme que a URL dele é a
   mesma usada em `../config.js`.
2. Compare cada arquivo conectado com esta cópia. Preserve as configurações
   privadas (código de convite e chave TMDB) e qualquer correção que exista só
   no projeto conectado.
3. Reconcile as mudanças descritas em `../docs/versao-2.1/README.md`.
4. Revise a diferença completa antes de criar uma versão nova do Web App.

Não faça `clasp push` usando a raiz do repositório: este projeto ainda não tem
um manifesto e uma configuração clasp de implantação versionados. A cópia local
contém valores de exemplo para configurações privadas.

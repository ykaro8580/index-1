# Preparação da versão 2.1

## Direção desta versão

- Backend e armazenamento: Google Sheets e Google Drive.
- Firebase: migração pausada; a branch `desenvolvimento-base` não deve usar
  SDK, configuração, autenticação ou chamadas Firebase.
- E-mails: registrados na coluna `email` da aba `Usuarios`, associados ao
  usuário do site.
- Publicação: primeiro atualizar e validar o Apps Script conectado à planilha;
  depois publicar o site. A interface não deve ser publicada antes do backend.

## Estado conferido

- A interface desta branch contém o campo de e-mail, a navegação Geral/Posts/
  Reviews e os ícones novos.
- `gs/Code.gs` prepara a coluna `Usuarios.email` sem reposicionar os dados e
  pede o e-mail no primeiro login de uma conta que ainda não o tem na planilha;
  grava o valor depois de validar as credenciais antigas.
- `gs/Posts.gs` contém o filtro de posts autorais e retorna o avatar da conta.
- `gs/Reviews.gs` retorna o avatar da conta.
- A implantação Apps Script apontada por `config.js` foi consultada em modo
  somente leitura: a versão publicada é a 10 e ainda não contém essas três
  capacidades.
- Os arquivos conectados `Código`, `Posts` e `review` diferem das cópias
  versionadas em `gs/`. `playlist` e `perfis` correspondem. As cópias locais
  também usam valores de exemplo para o código de convite e a chave TMDB; não
  devem substituir os valores da implantação conectada.
- A branch oficial `main` ainda tem o commit intermediário de associação
  Firebase. A troca para a base Sheets/Drive precisa ser integrada sem force-push
  e sem remover os dados do Firebase antes de confirmar o destino dos e-mails.

## Caminho seguro para concluir

1. No projeto Apps Script vinculado à planilha correta, reconciliar as alterações
   de e-mail e feed com o código já existente. Preservar configurações privadas,
   permissões, funções e otimizações específicas do projeto conectado.
2. Confirmar que `Usuarios` tem a coluna `email`. Se faltar, rodar a função
   idempotente de configuração que apenas acrescenta a coluna ao fim.
3. Implantar uma nova versão do Apps Script e validar login, cadastro, gravação
   do e-mail em `Usuarios`, feed geral, aba Posts, reviews, curtidas e comentários.
4. Para contas cujo e-mail ainda esteja somente no Firebase, o usuário o informa
   no primeiro login na versão Sheets/Drive; o backend grava em `Usuarios.email`
   após validar a conta antiga. Não presumir uma exportação automática do
   Firebase.
5. Integrar `desenvolvimento-base` à versão oficial, retirar dela o fluxo e os
   arquivos Firebase, revisar o diff e atualizar o cache do PWA.
6. Publicar a interface e conferir o endereço oficial. Só então marcar a versão
   2.1 como publicada.

## Proteções de dados e publicação

- A alteração da coluna `email` é aditiva; não renomeie abas ou colunas atuais.
- Não copie chaves, código de convite, tokens ou dados reais da planilha para o
  Git. Não substitua arquivos inteiros do Apps Script conectado pelos exemplos
  locais sem reconciliação.
- Esta documentação não executa `clasp push`, implantação do Apps Script,
  alteração de planilha, merge ou publicação do GitHub Pages.

# Versão 2.1 — estado e pendências

## Direção desta versão

- Backend e armazenamento: Google Sheets e Google Drive.
- Firebase: migração pausada; a branch `desenvolvimento-base` não deve usar
  SDK, configuração, autenticação ou chamadas Firebase.
- E-mails: registrados na coluna `email` da aba `Usuarios`, associados ao
  usuário do site.
- Publicação: concluída no GitHub Pages e na implantação Apps Script.

## Concluído

- A interface desta branch contém o campo de e-mail, a navegação Geral/Posts/
  Reviews e os ícones novos.
- `gs/Code.gs` prepara a coluna `Usuarios.email` sem reposicionar os dados e
  pede o e-mail no primeiro login de uma conta que ainda não o tem na planilha;
  grava o valor depois de validar as credenciais antigas.
- `gs/Posts.gs` contém o filtro de posts autorais e retorna o avatar da conta.
- `gs/Reviews.gs` retorna o avatar da conta.
- O Apps Script de produção foi atualizado para a versão 11 e mantém o mesmo
  endereço público e as permissões da implantação existente.
- A branch `desenvolvimento-base` foi integrada à `main`; o estado publicado não
  usa o fluxo Firebase. A tag `v2.1` marca a publicação e a correção do PWA será
  marcada como `v2.1.1`.
- A página oficial e os recursos estáticos foram conferidos por HTTP depois da
  publicação.

## E-mails de contas antigas

- O e-mail não é copiado em lote do Firebase. Cada usuário de uma conta antiga
  sem e-mail na planilha informa seu e-mail no primeiro login; o servidor
  verifica usuário e senha e grava em `Usuarios.email`.
- Novos cadastros continuam sujeitos ao código de convite configurado no Apps
  Script. O valor atual é um exemplo e impede cadastro até o responsável defini-lo
  diretamente no editor do Apps Script.

## Pendências visuais

- **Rodapé mobile:** a cápsula compacta com ícones foi publicada na `v2.1.1`.
  Na `v2.1.2`, alinhei o botão `+` à mesma base e ajustei o menu de criação para
  abrir logo acima dele.
- **Desktop:** as três opções de feed apareciam no final do conteúdo. Corrigi a
  ordem do HTML na branch `desenvolvimento-base` para colocá-las antes da lista
  de posts no feed e na página de reviews.
- **Primeiro acesso no celular:** a primeira abertura mostrou uma mistura entre
  a interface antiga e a nova: o botão de perfil apareceu como “Menu” e a barra
  inferior não apareceu. Entrar no próprio perfil e sair fez a interface
  atualizar corretamente. A correção agora força uma atualização do service
  worker e recarrega uma página já controlada quando a versão nova assume o
  controle. A proteção foi publicada na versão `v2.1.1`; ainda falta confirmar
  o resultado em um celular real.

A correção desktop está pronta. A proteção para o primeiro acesso mobile está
implementada e aguarda conferência depois da publicação.

## Versão 2.1.3 — publicação de vídeos

- A branch `desenvolvimento-base` ganhou uma opção de publicação de vídeo MP4,
  com limite de 15 MB e duração máxima de 120 segundos, validada no navegador e
  novamente no Apps Script pelo cabeçalho de duração do MP4.
- Os arquivos ficam na subpasta `RedeSocial/Videos`; a aba `Posts` recebe a
  coluna `video_id` ao fim, sem deslocar os campos existentes. Posts antigos
  continuam sem vídeo e são lidos normalmente.
- O feed usa o player de prévia do Drive. O arquivo é compartilhado com acesso
  por link, seguindo o comportamento já usado para fotos e músicas.
- O Apps Script recebeu a versão 12 na implantação pública existente; o endereço
  da API foi mantido. O site foi publicado na branch `main` e a tag `v2.1.3`
  identifica esta atualização.
- O teste local confirmou aceitação aos 120 segundos, rejeição acima de 120
  segundos e acima de 15 MB, além da leitura normal de posts antigos sem vídeo.
- Uma chamada sem sessão válida ao endpoint publicado foi recusada corretamente.
  O envio de um arquivo real pelo celular ainda deve ser conferido no site.

## Versão 2.1.4 — limite de 200 MB

- O envio de vídeos passa a usar blocos de 4 MB encaminhados ao upload retomável
  do Drive, evitando uma única requisição Base64 com o arquivo inteiro.
- O limite de tamanho passa a 200 MB. A duração continua limitada a 2 minutos;
  o servidor confere o cabeçalho MP4 enquanto os blocos são enviados.
- Posts antigos e clientes da v2.1.3 continuam compatíveis; o endpoint antigo
  de vídeo ainda aceita arquivos de até 15 MB.
- O Apps Script recebeu a versão 14 na implantação pública existente, sem mudar
  o endereço da API. O site acompanha na branch `main` e na tag `v2.1.4`.
- O envio em blocos foi simulado localmente com MP4 acima de 15 MB; 120 segundos
  passam, 121 segundos são recusados e arquivos acima de 200 MB são recusados.
- O endpoint publicado reconheceu a nova ação e recusou uma sessão inválida.
  Ainda falta conferir um vídeo real pelo site.

## Versão 2.1.5 — ajuste do player de vídeo

- O feed passa a usar o player nativo do navegador para os vídeos do Drive. Isso
  tira a barra de controles do iframe do Drive e a posiciona na parte inferior,
  além de dimensionar o quadro pela proporção real do vídeo.
- Se o navegador não conseguir carregar o arquivo como mídia, o post oferece
  um link para abrir o vídeo no Drive.
- O Apps Script e as abas da planilha não mudam; os IDs dos vídeos existentes
  continuam sendo usados. O service worker recebe uma nova versão para atualizar
  os arquivos do site instalado.

## Versão 2.1.6 — endereço de mídia do Drive

- A primeira versão do player nativo usou uma URL de download do Drive que falhou
  no vídeo real. O endereço foi trocado pelo endpoint de mídia `drive.usercontent`
  com confirmação de download, mantendo o player nativo e seus controles abaixo.
- Se o Drive ou o navegador ainda impedir a reprodução direta, o post mantém o
  link de contingência para abrir o arquivo no Drive.
- Nenhum dado foi migrado e o Apps Script não mudou. A publicação atualiza a
  versão do service worker para substituir os arquivos em cache.

## Teste do player na branch `desenvolvimento-video`

- A tentativa com o elemento HTML `video` foi retirada da branch de teste porque
  o navegador não conseguiu reproduzir o endereço direto do Drive.
- O player voltou ao iframe original `/preview`. O parâmetro `rm=minimal` tenta
  reduzir os controles extras do Drive. O quadro fica em 4:3 tanto no celular
  quanto no desktop, para dar altura suficiente à interface do player.
- Esta é uma tentativa visual. O player do iframe pertence ao Drive, então a
  página não consegue reposicionar seus controles internos com CSS. O resultado
  ainda precisa ser conferido com um vídeo real no celular e no PC.

### Ensaio seguinte: 1:1 no celular

- Mantém 4:3 no desktop e testa 1:1 em tela móvel, para dar mais altura e ver se
  os controles inferiores do iframe deixam de ficar cortados. A barra de busca
  interna do Drive pode continuar no alto; a página não controla essa posição.

## Proteções de dados e publicação

- A alteração da coluna `email` é aditiva; não renomeie abas ou colunas atuais.
- Não copie chaves, código de convite, tokens ou dados reais da planilha para o
  Git. Para futuras alterações do Apps Script, preserve configurações privadas.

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

## Versão 2.1.7 — player de vídeo com enquadramento ajustado

- O feed usa novamente o iframe de prévia do Drive, que reproduziu os vídeos
  existentes no teste. A tentativa com o elemento HTML `video` e o link direto
  foi descartada porque o navegador não conseguiu carregar o arquivo.
- O parâmetro `rm=minimal` pede uma interface reduzida. O quadro passou a usar
  proporção 4:3 no celular e no desktop, para evitar que os controles inferiores
  do Drive sejam cortados no desktop.
- O upload mantém o limite de 200 MB e 2 minutos e grava os arquivos em
  `RedeSocial/Videos`. O Apps Script não precisou mudar nesta versão.
- O teste local com o feed real mostrou o vídeo reproduzindo no celular; o
  enquadramento 4:3 também foi conferido no desktop antes da publicação.
- O service worker recebe uma chave nova para atualizar a interface instalada.

## Versão 2.1.8 — mais altura para controles no celular

- O iframe do Drive continua sendo usado, preservando a reprodução que foi
  validada no post real. O quadro passa de 4:3 para 1:1 em telas de celular; no
  desktop, permanece 4:3.
- A altura adicional pode evitar que os controles inferiores do player fiquem
  cortados. A posição da barra de progresso, desenhada pelo próprio Drive,
  continua fora do controle da página.
- Nenhuma alteração no upload ou no Apps Script. O service worker foi atualizado
  para entregar os novos estilos aos navegadores e ao PWA.

## Versão 2.1.9 — compactação de vídeo no navegador

- O formulário de vídeo oferece a opção de converter o MP4 para H.264/AAC em até
  720p antes do envio. A conversão roda no aparelho e mostra os tamanhos antes e
  depois; o arquivo convertido só é usado quando fica menor.
- A biblioteca Mediabunny é hospedada junto ao site e carregada apenas quando a
  pessoa escolhe compactar; depois fica disponível no cache do navegador. O fluxo
  de upload em blocos e os limites de 200 MB e 2 minutos continuam iguais; o Apps
  Script e o Drive não mudam.
- Esta versão não adiciona controles próprios ao player do feed. Os vídeos ainda
  usam a prévia do Drive, cujo iframe não permite ao site controlar os botões
  internos.

## Proteções de dados e publicação

- A alteração da coluna `email` é aditiva; não renomeie abas ou colunas atuais.
- Não copie chaves, código de convite, tokens ou dados reais da planilha para o
  Git. Para futuras alterações do Apps Script, preserve configurações privadas.

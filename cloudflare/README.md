# Vídeos de teste com Cloudflare R2

Esta branch separa a implementação nova do armazenamento antigo no Drive. A publicação oficial continua na versão com rodapé; este serviço ainda não está implantado e não recebe vídeos reais.

## Como funciona

1. O Apps Script valida a sessão, abre um envio multipart no Worker e guarda a sessão por usuário.
2. O navegador manda o MP4 em partes de 16 MiB diretamente ao Worker. Cada parte fica abaixo do limite de corpo de requisição do plano gratuito do Workers.
3. O Worker junta as partes no R2 e valida tamanho, estrutura MP4 e duração de até 120 segundos.
4. O Apps Script registra o post no Sheets. A reprodução usa um `<video>` próprio, com requisições HTTP Range atendidas pelo Worker.

O teto por vídeo é 200 MiB. O conversor do navegador tenta reduzir vídeos antes do envio; a conversão acontece no aparelho do usuário e não é necessária para vídeos que já cabem no limite.

## Configuração manual necessária

Não coloque segredos neste repositório nem os envie pelo chat.

1. Crie/acesse uma conta Cloudflare e ative R2. A cobrança é medida; há franquias mensais gratuitas documentadas, mas a ativação pode pedir cadastro de cobrança. Não presuma custo zero se as franquias forem excedidas.
2. Crie um bucket privado chamado `index-videos`.
3. Instale Node.js e Wrangler localmente e, dentro da pasta `cloudflare`, faça login com a conta Cloudflare correta. Publique o Worker `index-video-r2` a partir do `wrangler.jsonc`.
4. Configure os secrets do Worker:
   - `BROKER_SECRET`: segredo aleatório forte com pelo menos 32 caracteres.
   - `UPLOAD_TICKET_SECRET`: outro segredo aleatório forte, diferente do primeiro.
5. No Apps Script ligado à planilha correta, adicione `PostsR2.gs` e sincronize as alterações de `Code.gs` e `Posts.gs` com cuidado. Os `.gs` desta pasta são cópias locais e não atualizam o projeto Google ao salvar. Compare as mudanças com o código conectado, preservando convite, chave TMDB e correções privadas existentes.
6. Em **Configurações do projeto > Propriedades do script**, defina:
   - `R2_WORKER_URL`: URL `workers.dev` produzida pelo deploy.
   - `R2_BROKER_SECRET`: o mesmo valor configurado como secret `BROKER_SECRET` do Worker.
7. Implante uma nova versão de homologação do Web App GAS e use-a somente no site de teste. Aponte `config.js` de teste para essa implantação, sem alterar a configuração oficial.
8. Configure CORS para o domínio de teste e faça uma publicação, reprodução, busca de trecho, exclusão e tentativa com MP4 acima de dois minutos. Antes de produção, avalie custos, permissões e limites da conta.

O Worker aceita atualmente CORS de qualquer origem porque o ticket multipart é curto e assinado, e os vídeos são públicos por URL aleatória, como links compartilháveis. Antes de produção, restrinja CORS aos domínios oficiais e confirme se essa política de privacidade atende ao projeto.

## Desenvolvimento local

`wrangler dev` pode servir para validar rotas e interfaces, mas a integração completa depende de uma conta R2 e secrets configurados. Não use credenciais reais em `.env` versionado. A implantação, configuração da planilha e teste em aparelho precisam ser feitos depois da ativação manual da conta.

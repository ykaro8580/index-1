const LIMITE_VIDEO_R2_BYTES = 200 * 1024 * 1024;
const CHAVE_UPLOAD_R2 = 'video-r2-upload-';

function configuracaoR2_() {
  const props = PropertiesService.getScriptProperties();
  const worker = String(props.getProperty('R2_WORKER_URL') || '').trim().replace(/\/+$/, '');
  const broker = String(props.getProperty('R2_BROKER_SECRET') || '');
  if (!/^https:\/\/[a-z0-9-]+\.workers\.dev$/i.test(worker) || broker.length < 32) {
    throw new Error('O armazenamento de vídeos ainda não foi configurado.');
  }
  return { worker, broker };
}

function chamadaWorkerR2_(caminho, payload) {
  const config = configuracaoR2_();
  const resposta = UrlFetchApp.fetch(config.worker + caminho, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload || {}),
    headers: { 'X-Index-Broker': config.broker }, muteHttpExceptions: true
  });
  let dados;
  try { dados = JSON.parse(resposta.getContentText() || '{}'); }
  catch (ignorado) { throw new Error('O serviço de vídeos retornou uma resposta inválida.'); }
  if (resposta.getResponseCode() < 200 || resposta.getResponseCode() >= 300 || !dados.ok) {
    throw new Error(String(dados.erro || 'O serviço de vídeos não concluiu a operação.'));
  }
  return dados;
}

function iniciarUploadR2(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const tamanho = Number(d.tamanho);
  if (!Number.isSafeInteger(tamanho) || tamanho < 1 || tamanho > LIMITE_VIDEO_R2_BYTES) return { ok: false, erro: 'O vídeo deve ter até 200 MB.' };
  if (d.mime !== 'video/mp4') return { ok: false, erro: 'Formato não aceito. Use MP4.' };
  try {
    const config = configuracaoR2_();
    const inicio = chamadaWorkerR2_('/internal/uploads/start', { tamanho, mime: 'video/mp4', usuarioId: String(eu.id) });
    const estado = {
      uploadId: String(inicio.uploadId), key: String(inicio.key), ticket: String(inicio.ticket),
      postId: Utilities.getUuid(),
      usuarioId: String(eu.id), usuario: String(eu.usuario), legenda: String(d.legenda || '').trim().slice(0, 200),
      tamanho, partSize: Number(inicio.partSize), worker: config.worker, criado: Date.now()
    };
    if (!estado.uploadId || !estado.key || !estado.ticket || estado.partSize < 5 * 1024 * 1024 || estado.partSize > 64 * 1024 * 1024) {
      return { ok: false, erro: 'O serviço de vídeos retornou uma sessão incompleta.' };
    }
    PropertiesService.getScriptProperties().setProperty(CHAVE_UPLOAD_R2 + estado.usuarioId, JSON.stringify(estado));
    return { ok: true, uploadId: estado.uploadId, ticket: estado.ticket, worker: estado.worker, partSize: estado.partSize };
  } catch (err) {
    return { ok: false, erro: err.message || 'Não foi possível iniciar o envio do vídeo.' };
  }
}

function finalizarUploadR2(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const props = PropertiesService.getScriptProperties();
  const storageKey = CHAVE_UPLOAD_R2 + String(eu.id);
  const json = props.getProperty(storageKey);
  if (!json) return { ok: false, erro: 'A sessão de envio expirou. Selecione o vídeo novamente.' };
  const estado = JSON.parse(json);
  if (estado.uploadId !== String(d.upload_id) || estado.usuarioId !== String(eu.id)) return { ok: false, erro: 'Sessão de envio inválida.' };
  if (Date.now() - Number(estado.criado) > 30 * 60 * 1000) {
    props.deleteProperty(storageKey);
    return { ok: false, erro: 'O envio expirou. Selecione o vídeo novamente.' };
  }
  const partes = Array.isArray(d.partes) ? d.partes : [];
  const totalPartes = Math.ceil(estado.tamanho / estado.partSize);
  if (partes.length !== totalPartes || partes.some((p, i) => Number(p.partNumber) !== i + 1 || !String(p.etag || ''))) {
    return { ok: false, erro: 'O envio está incompleto. Tente publicar novamente.' };
  }
  try {
    const final = chamadaWorkerR2_('/internal/uploads/complete', {
      key: estado.key, uploadId: estado.uploadId, tamanho: estado.tamanho, parts: partes
    });
    if (final.key !== estado.key || Number(final.size) !== estado.tamanho || !Number.isFinite(Number(final.duration)) || Number(final.duration) <= 0 || Number(final.duration) > 120) {
      return { ok: false, erro: 'O serviço de vídeos não confirmou um MP4 válido de até 2 minutos.' };
    }
    const aba = SpreadsheetApp.getActive().getSheetByName('Posts');
    const colunas = garantirColunasVideoPosts_(aba);
    const cabecalhos = aba.getRange(1, 1, 1, aba.getLastColumn()).getDisplayValues()[0].map(v => String(v).trim());
    const existente = ler('Posts').linhas.some(p => String(p.id) === estado.postId);
    if (!existente) {
      const valores = {
        id: estado.postId, usuario_id: estado.usuarioId, usuario: estado.usuario, tipo: 'video',
        titulo: '', legenda: estado.legenda, imagem_id: '', audio_id: '', criado_em: new Date(),
        video_id: estado.key, video_storage: 'r2'
      };
      aba.appendRow(cabecalhos.map(campo => Object.prototype.hasOwnProperty.call(valores, campo) ? valores[campo] : ''));
    }
    props.deleteProperty(storageKey);
    return { ok: true };
  } catch (err) {
    return { ok: false, erro: err.message || 'O vídeo foi enviado, mas não foi possível concluir o post.' };
  }
}

function apagarVideoR2_(key) {
  const valor = String(key || '');
  if (!/^videos\/[0-9a-f-]{36}\.mp4$/i.test(valor)) throw new Error('Identificador de vídeo R2 inválido.');
  chamadaWorkerR2_('/internal/videos/delete', { key: valor });
}

function urlVideoR2_(key) {
  const config = configuracaoR2_();
  const caminho = String(key || '').split('/').map(encodeURIComponent).join('/');
  return config.worker + '/v/' + caminho;
}

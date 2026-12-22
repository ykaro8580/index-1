// Novo arquivo no mesmo projeto do Apps Script (ele enxerga o Code.gs automaticamente).
const NOME_PASTA = 'RedeSocial';
const SESSAO_EXPIRADA = { ok: false, erro: 'Sessão expirada. Entre de novo.' };
const LIMITE_VIDEO_BYTES = 200 * 1024 * 1024;
const TAMANHO_BLOCO_VIDEO = 4 * 1024 * 1024;

function pasta() {
  const it = DriveApp.getFoldersByName(NOME_PASTA);
  return it.hasNext() ? it.next() : DriveApp.createFolder(NOME_PASTA);
}

function pastaVideos_() {
  const pai = pasta();
  const it = pai.getFoldersByName('Videos');
  return it.hasNext() ? it.next() : pai.createFolder('Videos');
}

function chaveUploadVideo_(usuarioId) { return 'video-upload-' + String(usuarioId); }

function lerCabecalho_(cabecalhos, nome) {
  const chave = Object.keys(cabecalhos || {}).find(k => k.toLowerCase() === nome.toLowerCase());
  return chave ? String(cabecalhos[chave]) : '';
}

function iniciarUploadVideo(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const tamanho = Number(d.tamanho);
  if (!Number.isSafeInteger(tamanho) || tamanho < 1 || tamanho > LIMITE_VIDEO_BYTES) {
    return { ok: false, erro: 'O vídeo deve ter até 200 MB.' };
  }
  if (d.mime !== 'video/mp4') return { ok: false, erro: 'Formato não aceito. Use MP4.' };

  const propriedades = PropertiesService.getScriptProperties();
  const chave = chaveUploadVideo_(eu.id);
  propriedades.deleteProperty(chave);
  const uploadId = Utilities.getUuid();
  const metadata = { name: 'video-' + uploadId + '.mp4', mimeType: 'video/mp4', parents: [pastaVideos_().getId()] };
  const resposta = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,parents', {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(metadata),
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'X-Upload-Content-Type': 'video/mp4',
      'X-Upload-Content-Length': String(tamanho)
    }, muteHttpExceptions: true, followRedirects: false
  });
  if (resposta.getResponseCode() !== 200 && resposta.getResponseCode() !== 201) {
    return { ok: false, erro: 'Não foi possível iniciar o envio ao Drive. Tente novamente.' };
  }
  const sessao = lerCabecalho_(resposta.getHeaders(), 'Location');
  if (!/^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?/.test(sessao)) {
    return { ok: false, erro: 'O Drive não retornou uma sessão de envio válida.' };
  }
  const estado = {
    uploadId, usuarioId: String(eu.id), usuario: String(eu.usuario), legenda: String(d.legenda || '').trim().slice(0, 200),
    tamanho, sessao, offset: 0, fileId: '', scan: { pos: 0, modo: 'top', moovFim: 0, tail: [], duracao: null, ftyp: false }
  };
  propriedades.setProperty(chave, JSON.stringify(estado));
  return { ok: true, uploadId, bloco: TAMANHO_BLOCO_VIDEO };
}

function avancarScannerMp4_(estado, bytes, offset) {
  const scan = estado.scan;
  const anterior = scan.tail || [];
  const dados = anterior.concat(Array.from(bytes));
  const base = offset - anterior.length;
  const limite = offset + bytes.length;
  const u8 = pos => dados[pos - base] & 255;
  const u32 = pos => u8(pos) * 16777216 + u8(pos + 1) * 65536 + u8(pos + 2) * 256 + u8(pos + 3);
  const texto = pos => String.fromCharCode(u8(pos), u8(pos + 1), u8(pos + 2), u8(pos + 3));
  let pos = scan.pos;
  let passos = 0;

  function caixa(posicao, fim) {
    if (posicao < base || posicao + 8 > limite || posicao + 8 > fim) return null;
    let tamanho = u32(posicao), cab = 8;
    if (tamanho === 1) {
      if (posicao + 16 > limite || posicao + 16 > fim) return null;
      tamanho = u32(posicao + 8) * 4294967296 + u32(posicao + 12);
      cab = 16;
    } else if (tamanho === 0) tamanho = fim - posicao;
    if (tamanho < cab || posicao + tamanho > fim || posicao + tamanho > estado.tamanho) throw new Error('O arquivo MP4 está inválido.');
    return { tipo: texto(posicao + 4), inicio: posicao + cab, fim: posicao + tamanho };
  }

  while (pos < limite && passos++ < 10000) {
    if (scan.modo === 'top') {
      const box = caixa(pos, estado.tamanho);
      if (!box) break;
      if (pos === 0 && box.tipo !== 'ftyp') throw new Error('O arquivo escolhido não é um MP4 válido.');
      if (box.tipo === 'ftyp') scan.ftyp = true;
      if (box.tipo === 'moov') { scan.modo = 'moov'; scan.moovFim = box.fim; pos = box.inicio; }
      else pos = box.fim;
    } else {
      if (pos >= scan.moovFim) { scan.modo = 'top'; continue; }
      const box = caixa(pos, scan.moovFim);
      if (!box) break;
      if (box.tipo === 'mvhd') {
        const versao = u8(box.inicio);
        if (versao !== 0 && versao !== 1) throw new Error('A duração deste MP4 não pôde ser validada.');
        const posEscala = box.inicio + (versao === 1 ? 20 : 12);
        const posDuracao = posEscala + 4;
        if (posDuracao + (versao === 1 ? 8 : 4) > box.fim) throw new Error('O cabeçalho de duração do MP4 está inválido.');
        if (posDuracao + (versao === 1 ? 8 : 4) > limite) break;
        const escala = u32(posEscala);
        const ticks = versao === 1 ? u32(posDuracao) * 4294967296 + u32(posDuracao + 4) : u32(posDuracao);
        scan.duracao = escala ? ticks / escala : NaN;
        if (!Number.isFinite(scan.duracao) || scan.duracao <= 0) throw new Error('A duração deste MP4 não pôde ser validada.');
        if (scan.duracao > 120) throw new Error('O vídeo deve ter no máximo 2 minutos.');
      }
      pos = box.fim;
    }
  }
  if (passos >= 10000) throw new Error('O cabeçalho do MP4 contém caixas demais.');
  scan.pos = pos;
  scan.tail = dados.slice(-64);
}

function enviarChunkVideo(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const propriedades = PropertiesService.getScriptProperties();
  const chave = chaveUploadVideo_(eu.id);
  const json = propriedades.getProperty(chave);
  if (!json) return { ok: false, erro: 'A sessão de envio expirou. Selecione o vídeo novamente.' };
  const estado = JSON.parse(json);
  if (estado.uploadId !== String(d.upload_id) || estado.usuarioId !== String(eu.id)) return { ok: false, erro: 'Sessão de envio inválida.' };
  if (estado.fileId) return { ok: true, offset: estado.tamanho, enviado: true };
  const offset = Number(d.offset);
  if (Number.isSafeInteger(offset) && offset >= 0 && offset < estado.offset) return { ok: true, offset: estado.offset, enviado: false };
  if (!Number.isSafeInteger(offset) || offset < 0 || offset !== estado.offset || offset >= estado.tamanho) {
    return { ok: false, erro: 'O envio perdeu a sequência. Reinicie o envio do vídeo.' };
  }
  const bytes = Utilities.base64Decode(String(d.dados || ''));
  const esperado = Math.min(TAMANHO_BLOCO_VIDEO, estado.tamanho - offset);
  if (!bytes.length || bytes.length !== esperado) return { ok: false, erro: 'O bloco de vídeo está incompleto. Tente novamente.' };

  const fim = offset + bytes.length - 1;
  const resposta = UrlFetchApp.fetch(estado.sessao, {
    method: 'put', contentType: 'video/mp4', payload: bytes,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'Content-Range': 'bytes ' + offset + '-' + fim + '/' + estado.tamanho },
    muteHttpExceptions: true, followRedirects: false
  });
  const codigo = resposta.getResponseCode();
  if (codigo === 308) {
    const range = lerCabecalho_(resposta.getHeaders(), 'Range');
    const recebido = /^bytes=0-(\d+)$/.exec(range);
    if (!recebido) return { ok: false, erro: 'O Drive não confirmou o bloco enviado. Tente novamente.' };
    const novoOffset = Number(recebido[1]) + 1;
    if (novoOffset <= offset || novoOffset > offset + bytes.length || novoOffset > estado.tamanho) return { ok: false, erro: 'O Drive retornou uma posição de envio inválida.' };
    try { avancarScannerMp4_(estado, bytes.slice(0, novoOffset - offset), offset); }
    catch (err) { propriedades.deleteProperty(chave); return { ok: false, erro: err.message }; }
    estado.offset = novoOffset;
    propriedades.setProperty(chave, JSON.stringify(estado));
    return { ok: true, offset: novoOffset, enviado: false };
  }
  if (codigo !== 200 && codigo !== 201) return { ok: false, erro: 'O Drive recusou um bloco do vídeo. Tente novamente.' };
  try { avancarScannerMp4_(estado, bytes, offset); }
  catch (err) {
    const metadata = JSON.parse(resposta.getContentText() || '{}');
    if (metadata.id) { try { DriveApp.getFileById(metadata.id).setTrashed(true); } catch (ignorado) {} }
    propriedades.deleteProperty(chave);
    return { ok: false, erro: err.message };
  }
  const arquivo = JSON.parse(resposta.getContentText() || '{}');
  if (!arquivo.id || offset + bytes.length !== estado.tamanho) return { ok: false, erro: 'O Drive encerrou o envio antes de receber o vídeo completo.' };
  estado.fileId = String(arquivo.id);
  estado.offset = estado.tamanho;
  propriedades.setProperty(chave, JSON.stringify(estado));
  return { ok: true, offset: estado.tamanho, enviado: true };
}

function finalizarUploadVideo(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const propriedades = PropertiesService.getScriptProperties();
  const chave = chaveUploadVideo_(eu.id);
  const json = propriedades.getProperty(chave);
  if (!json) return { ok: false, erro: 'A sessão de envio expirou. Selecione o vídeo novamente.' };
  const estado = JSON.parse(json);
  if (estado.uploadId !== String(d.upload_id) || estado.usuarioId !== String(eu.id) || !estado.fileId || estado.offset !== estado.tamanho) {
    return { ok: false, erro: 'O vídeo ainda não terminou de ser enviado.' };
  }
  if (!Number.isFinite(estado.scan.duracao) || estado.scan.duracao <= 0 || estado.scan.duracao > 120) {
    try { DriveApp.getFileById(estado.fileId).setTrashed(true); } catch (ignorado) {}
    propriedades.deleteProperty(chave);
    return { ok: false, erro: 'O vídeo precisa ser um MP4 válido de até 2 minutos.' };
  }
  try {
    DriveApp.getFileById(estado.fileId).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    const aba = SpreadsheetApp.getActive().getSheetByName('Posts');
    garantirColunaVideoPosts_(aba);
    const cabecalhos = aba.getRange(1, 1, 1, aba.getLastColumn()).getDisplayValues()[0].map(v => String(v).trim());
    const existente = ler('Posts').linhas.some(p => String(p.id) === estado.uploadId);
    if (!existente) {
      const valores = { id: estado.uploadId, usuario_id: estado.usuarioId, usuario: estado.usuario, tipo: 'video', titulo: '', legenda: estado.legenda, imagem_id: '', audio_id: '', criado_em: new Date(), video_id: estado.fileId };
      aba.appendRow(cabecalhos.map(campo => Object.prototype.hasOwnProperty.call(valores, campo) ? valores[campo] : ''));
    }
    propriedades.deleteProperty(chave);
    return { ok: true };
  } catch (err) {
    return { ok: false, erro: 'O vídeo foi enviado, mas não foi possível concluir o post. Tente novamente.' };
  }
}

// Acrescenta o campo ao fim sem alterar a ordem dos dados existentes.
function garantirColunaVideoPosts_(aba) {
  if (!aba) throw new Error('A aba Posts não foi encontrada.');
  if (aba.getLastRow() === 0) aba.appendRow(ABAS.Posts);
  const total = Math.max(aba.getLastColumn(), 1);
  const cabecalhos = aba.getRange(1, 1, 1, total).getDisplayValues()[0].map(v => String(v).trim());
  let indice = cabecalhos.indexOf('video_id');
  if (indice < 0) {
    indice = cabecalhos.length;
    if (indice >= aba.getMaxColumns()) aba.insertColumnAfter(aba.getMaxColumns());
    aba.getRange(1, indice + 1).setNumberFormat('@').setValue('video_id');
  }
  aba.getRange(1, indice + 1, aba.getMaxRows(), 1).setNumberFormat('@');
  return indice + 1;
}

function salvarVideo(base64, mime, nome) {
  if (!base64) return '';
  if (mime !== 'video/mp4') throw new Error('Formato de vídeo não aceito. Use MP4.');
  const bytes = Utilities.base64Decode(base64);
  if (bytes.length > 15 * 1024 * 1024) throw new Error('O vídeo passa de 15 MB.');
  const duracao = duracaoMp4Segundos_(bytes);
  if (!Number.isFinite(duracao) || duracao <= 0) throw new Error('Não foi possível validar a duração deste MP4.');
  if (duracao > 120) throw new Error('O vídeo deve ter no máximo 2 minutos.');
  const arquivo = pastaVideos_().createFile(Utilities.newBlob(bytes, mime, nome + '.mp4'));
  arquivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return arquivo.getId();
}

// Lê o cabeçalho mvhd do contêiner MP4 para aplicar o limite também no servidor.
function duracaoMp4Segundos_(bytes) {
  const u8 = i => bytes[i] & 255;
  const u32 = i => u8(i) * 16777216 + u8(i + 1) * 65536 + u8(i + 2) * 256 + u8(i + 3);
  const tipo = i => String.fromCharCode(u8(i), u8(i + 1), u8(i + 2), u8(i + 3));
  function cabecalho(i, fim) {
    if (i + 8 > fim) return null;
    let tamanho = u32(i), inicio = i + 8;
    if (tamanho === 1) {
      if (i + 16 > fim) return null;
      tamanho = u32(i + 8) * 4294967296 + u32(i + 12);
      inicio = i + 16;
    } else if (tamanho === 0) tamanho = fim - i;
    if (tamanho < inicio - i || i + tamanho > fim) return null;
    return { tipo: tipo(i + 4), inicio, fim: i + tamanho };
  }
  let moov = null;
  for (let i = 0; i < bytes.length;) {
    const box = cabecalho(i, bytes.length);
    if (!box) return NaN;
    if (box.tipo === 'moov') { moov = box; break; }
    i = box.fim;
  }
  if (!moov) return NaN;
  for (let i = moov.inicio; i < moov.fim;) {
    const box = cabecalho(i, moov.fim);
    if (!box) return NaN;
    if (box.tipo === 'mvhd') {
      const versao = u8(box.inicio), posEscala = box.inicio + (versao === 1 ? 20 : 12);
      const posDuracao = posEscala + 4;
      if (posDuracao + (versao === 1 ? 8 : 4) > box.fim) return NaN;
      const escala = u32(posEscala);
      const ticks = versao === 1 ? u32(posDuracao) * 4294967296 + u32(posDuracao + 4) : u32(posDuracao);
      return escala ? ticks / escala : NaN;
    }
    i = box.fim;
  }
  return NaN;
}

function salvarArquivo(base64, mime, nome, tiposOk, maxMB) {
  if (!base64) return '';
  if (!tiposOk.some(t => String(mime).indexOf(t) === 0)) throw new Error('Formato não aceito (' + (mime || 'desconhecido') + '). Use jpg, png ou webp para foto e mp3, m4a ou wav para música.');
  const bytes = Utilities.base64Decode(base64);
  if (bytes.length > maxMB * 1024 * 1024) throw new Error('Arquivo grande demais (máximo ' + maxMB + ' MB).');
  const arq = pasta().createFile(Utilities.newBlob(bytes, mime, nome));
  arq.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return arq.getId();
}

function postar(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  if (!d.imagem && !d.audio && !d.video) return { ok: false, erro: 'Escolha uma foto, uma música ou um vídeo.' };
  if (d.video && (d.imagem || d.audio)) return { ok: false, erro: 'Para este teste, publique o vídeo sozinho, sem foto ou música.' };
  const titulo = String(d.titulo || '').trim().slice(0, 60);
  if (d.audio && !titulo) return { ok: false, erro: 'Dê um título para a música.' };
  const legenda = String(d.legenda || '').trim().slice(0, 200);
  const imagemId = salvarArquivo(d.imagem, d.imagem_mime, 'img-' + Date.now(), ['image/'], 3);
  const audioId = salvarArquivo(d.audio, d.audio_mime, 'mus-' + Date.now(), ['audio/'], 8);
  const videoId = salvarVideo(d.video, d.video_mime, 'video-' + Date.now());
  const tipo = videoId ? 'video' : imagemId && audioId ? 'foto+musica' : audioId ? 'musica' : 'foto';
  const aba = SpreadsheetApp.getActive().getSheetByName('Posts');
  garantirColunaVideoPosts_(aba);
  const valores = { id: Utilities.getUuid(), usuario_id: String(eu.id), usuario: String(eu.usuario), tipo, titulo, legenda, imagem_id: imagemId, audio_id: audioId, criado_em: new Date(), video_id: videoId };
  const cabecalhos = aba.getRange(1, 1, 1, aba.getLastColumn()).getDisplayValues()[0].map(v => String(v).trim());
  aba.appendRow(cabecalhos.map(chave => Object.prototype.hasOwnProperty.call(valores, chave) ? valores[chave] : ''));
  return { ok: true };
}

// monta os posts já com curtidas, comentários e se o usuário salvou na playlist
function postsComExtras(posts, eu, perfisExistentes) {
  const curtidas = ler('Curtidas').linhas, coment = ler('Comentarios').linhas, salvas = ler('Playlist').linhas;
  const fotos = {};
  (perfisExistentes || ler('Perfis').linhas).forEach(x => { fotos[String(x.usuario_id)] = String(x.foto_id || ''); });
  return posts.map(p => {
    const id = String(p.id);
    const dele = curtidas.filter(c => String(c.post_id) === id);
    return {
      id, usuario: String(p.usuario), tipo: p.tipo, titulo: p.titulo, legenda: p.legenda,
      imagem: String(p.imagem_id || ''), audio: String(p.audio_id || ''), video: String(p.video_id || ''), criado_em: p.criado_em,
      curtidas: dele.length,
      curti: dele.some(c => String(c.usuario_id) === String(eu.id)),
      comentarios: coment.filter(c => String(c.post_id) === id).length,
      avatar: fotos[String(p.usuario_id)] || '',
      salvo: salvas.some(s => String(s.post_id) === id && String(s.usuario_id) === String(eu.id))
    };
  });
}

// feed geral com posts e reviews misturados, do mais novo ao mais antigo (cada item traz kind: 'post' ou 'review').
// Com d.usuario, só o que aquele perfil publicou.
function feed(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  let posts = ler('Posts').linhas, revs = ler('Reviews').linhas;
  if (d.conteudo === 'posts') revs = [];
  if (d.usuario) {
    posts = posts.filter(p => String(p.usuario) === String(d.usuario));
    revs = revs.filter(r => String(r.usuario) === String(d.usuario));
  }
  const maisNovo = (a, b) => new Date(b.criado_em) - new Date(a.criado_em);
  posts.sort(maisNovo);
  revs.sort(maisNovo);
  const juntos = posts.slice(0, 50).map(x => ({ tipo: 'post', x }))
    .concat(revs.slice(0, 50).map(x => ({ tipo: 'review', x })))
    .sort((a, b) => maisNovo(a.x, b.x)).slice(0, 50);
  const perfis = ler('Perfis').linhas;
  const dosPosts = postsComExtras(juntos.filter(j => j.tipo === 'post').map(j => j.x), eu, perfis);
  const dasReviews = reviewsComExtras(juntos.filter(j => j.tipo === 'review').map(j => j.x), eu, perfis);
  let ip = 0, ir = 0;
  const itens = juntos.map(j => j.tipo === 'post'
    ? Object.assign({ kind: 'post' }, dosPosts[ip++])
    : Object.assign({ kind: 'review' }, dasReviews[ir++]));
  const perfilEu = perfis.find(p => String(p.usuario_id) === String(eu.id));
  return { ok: true, eu: String(eu.usuario), avatarEu: String(perfilEu && perfilEu.foto_id || ''), posts: itens, perfil: d.usuario ? perfilPublico(d.usuario, eu) : null };
}

// playlist de um perfil: as músicas que a pessoa salvou, da mais recente para a mais antiga
function playlist(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const dono = ler('Usuarios').linhas.find(u => String(u.usuario) === String(d.usuario));
  if (!dono) return { ok: true, eu: String(eu.usuario), posts: [], perfil: null };
  const salvas = ler('Playlist').linhas.filter(s => String(s.usuario_id) === String(dono.id))
    .sort((a, b) => new Date(b.criado_em) - new Date(a.criado_em));
  const todos = ler('Posts').linhas;
  const posts = salvas.map(s => todos.find(p => String(p.id) === String(s.post_id))).filter(Boolean);
  return { ok: true, eu: String(eu.usuario), posts: postsComExtras(posts, eu), perfil: perfilPublico(d.usuario, eu) };
}

// salvar e tirar da playlist no mesmo botão
function salvar(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const post = ler('Posts').linhas.find(p => String(p.id) === String(d.post_id));
  if (!post || !post.audio_id) return { ok: false, erro: 'Só dá para salvar posts com música.' };
  const t = ler('Playlist');
  const i = t.linhas.findIndex(x => String(x.usuario_id) === String(eu.id) && String(x.post_id) === String(d.post_id));
  if (i >= 0) { t.aba.deleteRow(i + 2); return { ok: true, salvo: false }; }
  t.aba.appendRow([String(eu.id), String(d.post_id), new Date()]);
  return { ok: true, salvo: true };
}

// curtir e descurtir no mesmo botão
function curtir(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  if (!alvoDe(d.post_id)) return { ok: false, erro: 'Post não encontrado.' };
  const c = ler('Curtidas');
  const i = c.linhas.findIndex(x => String(x.post_id) === String(d.post_id) && String(x.usuario_id) === String(eu.id));
  if (i >= 0) { c.aba.deleteRow(i + 2); return { ok: true, curti: false }; }
  c.aba.appendRow([String(d.post_id), String(eu.id), new Date()]);
  return { ok: true, curti: true };
}

// só o dono apaga: remove o post, as curtidas dele e manda os arquivos para a lixeira do Drive
function apagar(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const p = ler('Posts');
  const i = p.linhas.findIndex(x => String(x.id) === String(d.post_id));
  if (i < 0) return { ok: false, erro: 'Post não encontrado.' };
  const post = p.linhas[i];
  if (String(post.usuario_id) !== String(eu.id)) return { ok: false, erro: 'Você só pode apagar os seus posts.' };
  ['Curtidas', 'Comentarios', 'Playlist'].forEach(nome => removerLinhas(nome, 'post_id', d.post_id));
  removerLinhas('PlaylistItens', 'ref', d.post_id);
  [post.imagem_id, post.audio_id, post.video_id].forEach(id => {
    if (!id) return;
    try { DriveApp.getFileById(String(id)).setTrashed(true); } catch (err) {}
  });
  p.aba.deleteRow(i + 2);
  return { ok: true };
}

// entrega a música em base64: o site monta o áudio a partir disso (o link direto do Drive bloqueia o player)
function baixarAudio(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const p = ler('Posts').linhas.find(x => String(x.id) === String(d.post_id));
  if (!p || !p.audio_id) return { ok: false, erro: 'Música não encontrada.' };
  const blob = DriveApp.getFileById(String(p.audio_id)).getBlob();
  return { ok: true, mime: blob.getContentType(), dados: Utilities.base64Encode(blob.getBytes()) };
}

function removerLinhas(nome, campo, valor) {
  const t = ler(nome);
  for (let k = t.linhas.length - 1; k >= 0; k--) {
    if (String(t.linhas[k][campo]) === String(valor)) t.aba.deleteRow(k + 2);
  }
}

// ---------- comentários ----------
// carregados só quando alguém abre o post; o dono do post também pode apagar os comentários dele
function comentarios(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const post = alvoDe(d.post_id);
  const souDono = !!post && String(post.usuario_id) === String(eu.id);
  const lista = ler('Comentarios').linhas.filter(c => String(c.post_id) === String(d.post_id))
    .sort((a, b) => new Date(a.criado_em) - new Date(b.criado_em))
    .map(c => ({ id: String(c.id), usuario: String(c.usuario), texto: String(c.texto), pode: souDono || String(c.usuario_id) === String(eu.id) }));
  return { ok: true, comentarios: lista };
}

function comentar(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const texto = String(d.texto || '').trim().slice(0, 300);
  if (!texto) return { ok: false, erro: 'Escreva algo antes de enviar.' };
  if (!alvoDe(d.post_id)) return { ok: false, erro: 'Post não encontrado.' };
  const id = Utilities.getUuid();
  SpreadsheetApp.getActive().getSheetByName('Comentarios')
    .appendRow([id, String(d.post_id), String(eu.id), String(eu.usuario), texto, new Date()]);
  return { ok: true, comentario: { id, usuario: String(eu.usuario), texto, pode: true } };
}

function apagarComentario(d) {
  const eu = usuarioDoToken(d.token);
  if (!eu) return SESSAO_EXPIRADA;
  const c = ler('Comentarios');
  const i = c.linhas.findIndex(x => String(x.id) === String(d.comentario_id));
  if (i < 0) return { ok: false, erro: 'Comentário não encontrado.' };
  const post = alvoDe(c.linhas[i].post_id);
  const pode = String(c.linhas[i].usuario_id) === String(eu.id) || (post && String(post.usuario_id) === String(eu.id));
  if (!pode) return { ok: false, erro: 'Você não pode apagar este comentário.' };
  c.aba.deleteRow(i + 2);
  return { ok: true };
}

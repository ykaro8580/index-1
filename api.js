import { auth, db } from "./firebase-config.js";
import {
    createUserWithEmailAndPassword, onAuthStateChanged,
    reload, sendEmailVerification, sendPasswordResetEmail,
    signInWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js";
import {
    average, collection, count, deleteDoc, doc, documentId,
    getAggregateFromServer, getCountFromServer, getDoc, getDocs, increment, limit, orderBy,
    query, serverTimestamp, setDoc, updateDoc, where, writeBatch
} from "https://www.gstatic.com/firebasejs/13.2.0/firebase-firestore.js";

const profileCache = new Map();
export const authReady = new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, (user) => { stop(); resolve(user); }, () => { stop(); resolve(null); });
});

function falha(erro) { return { ok: false, erro }; }
function mensagemAuth(err) {
    const code = String(err && err.code || "");
    const mensagens = {
        "auth/invalid-email": "Digite um e-mail válido.",
        "auth/invalid-credential": "E-mail ou senha incorretos.",
        "auth/user-not-found": "E-mail ou senha incorretos.",
        "auth/wrong-password": "E-mail ou senha incorretos.",
        "auth/email-already-in-use": "Este e-mail já tem conta. Entre ou conclua o cadastro com convite.",
        "auth/weak-password": "A senha precisa ter pelo menos 6 caracteres.",
        "auth/too-many-requests": "Muitas tentativas. Aguarde um pouco e tente de novo.",
        "auth/network-request-failed": "Sem conexão com o Firebase. Verifique a internet.",
        "auth/unauthorized-domain": "Este endereço ainda não está autorizado no Firebase.",
        "auth/operation-not-allowed": "O login por e-mail ainda não está ativado no Firebase."
    };
    return mensagens[code] || "Não foi possível autenticar. Tente novamente.";
}
function iso(value) {
    if (!value) return "";
    const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}
function userUrl(id) { return id ? "https://lh3.googleusercontent.com/d/" + id : ""; }
function docData(snapshot) { return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null; }

async function perfilDoUid(uid, refresh = false) {
    if (!refresh && profileCache.has(uid)) return profileCache.get(uid);
    const snapshot = await getDoc(doc(db, "usuarios", uid));
    const perfil = docData(snapshot);
    if (perfil) profileCache.set(uid, perfil);
    else profileCache.delete(uid);
    return perfil;
}

async function sessao() {
    await authReady;
    const user = auth.currentUser;
    if (!user) return null;
    const profile = await perfilDoUid(user.uid);
    return profile ? { user, profile } : null;
}

async function uidDoHandle(handle) {
    const nome = String(handle || "").replace(/^@/, "").toLowerCase();
    if (!nome) return null;
    const result = await getDoc(doc(db, "handles", nome));
    return result.exists() ? String(result.data().uid || "") : null;
}

async function buscarPerfil(handle) {
    const uid = await uidDoHandle(handle);
    return uid ? perfilDoUid(uid) : null;
}

function favoritoDaTela(item) {
    return {
        categoria: item.categoria,
        item_id: item.itemId,
        titulo: item.titulo,
        detalhe: item.detalhe,
        capa_url: item.capaUrl
    };
}

async function perfilPublico(uid, atual) {
    const profile = await perfilDoUid(uid);
    if (!profile) return null;
    const souEu = uid === atual.user.uid;
    const resultado = {
        usuario: profile.usuario,
        nome: profile.nome || profile.usuario,
        bio: profile.bio || "",
        foto: profile.fotoDriveId || "",
        foto_url: profile.fotoUrl || "",
        cor: profile.cor || "laranja",
        fixada_id: profile.fixadaId || "",
        favoritos: (profile.favoritos || []).map(favoritoDaTela),
        fixada: null,
        souEu
    };
    if (resultado.fixada_id) {
        const pinned = await getDoc(doc(db, "posts", resultado.fixada_id));
        if (pinned.exists() && pinned.data().autorId === uid && pinned.data().audioDriveId &&
            (!pinned.data().oculto || souEu)) {
            const dadosFeed = await prepararDadosFeed([{ kind: "post", snap: pinned }], atual);
            resultado.fixada = await mapPost(pinned, atual, dadosFeed);
        }
    }
    if (souEu) {
        const mine = await getDocs(query(collection(db, "posts"), where("autorId", "==", uid), orderBy("criadoEm", "desc"), limit(100)));
        resultado.minhas_musicas = mine.docs.filter(s => s.data().audioDriveId).map(s => ({ id: s.id, titulo: s.data().titulo }));
    }
    return resultado;
}

function chunks(values, size = 30) {
    const result = [];
    for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size));
    return result;
}

async function mapInBatches(values, mapper, size = 20) {
    const output = [];
    for (const group of chunks(values, size)) {
        output.push(...await Promise.all(group.map(mapper)));
    }
    return output;
}

async function prepararDadosFeed(refs, atual) {
    const autores = [...new Set(refs.map(item => item.snap.data().autorId).filter(Boolean))];
    const ausentes = autores.filter(uid => !profileCache.has(uid));
    await Promise.all(chunks(ausentes).map(async grupo => {
        const encontrados = await firestoreComEtapa_("autores", () => getDocs(query(collection(db, "usuarios"), where(documentId(), "in", grupo))));
        const retornados = new Set();
        encontrados.docs.forEach(snapshot => {
            const profile = docData(snapshot);
            profileCache.set(snapshot.id, profile);
            retornados.add(snapshot.id);
        });
        grupo.forEach(uid => { if (!retornados.has(uid)) profileCache.set(uid, null); });
    }));

    const postsComAudio = refs
        .filter(item => item.kind === "post" && item.snap.data().audioDriveId)
        .map(item => item.snap.id);
    const salvos = await Promise.all(chunks(postsComAudio).map(async grupo => {
        if (!grupo.length) return [];
        const encontrados = await firestoreComEtapa_("salvas", () => getDocs(query(
            collection(db, "usuarios", atual.user.uid, "salvas"),
            where(documentId(), "in", grupo)
        )));
        return encontrados.docs.map(snapshot => snapshot.id);
    }));

    const curtidas = await mapInBatches(refs, async item => {
        const colecao = item.kind === "post" ? "posts" : "reviews";
        const curtida = await firestoreComEtapa_("curtidas", () => getDoc(
            doc(db, colecao, item.snap.id, "curtidas", atual.user.uid)
        ));
        return curtida.exists() ? `${item.kind}__${item.snap.id}` : null;
    });

    return {
        autores: new Map(autores.map(uid => [uid, profileCache.get(uid) || null])),
        salvos: new Set(salvos.flat()),
        curtidas: new Set(curtidas.filter(Boolean))
    };
}

async function firestoreComEtapa_(etapa, executar) {
    try {
        return await executar();
    } catch (err) {
        const marcado = new Error("Falha em consulta do Firestore.");
        marcado.code = err && err.code;
        marcado.etapa = etapa;
        throw marcado;
    }
}

async function mapPost(snapshot, atual, dadosFeed) {
    const value = snapshot.data();
    const author = dadosFeed.autores.get(value.autorId);
    return {
        id: snapshot.id,
        usuario: value.autorUsuario,
        tipo: value.tipo,
        titulo: value.titulo || "",
        legenda: value.legenda || "",
        imagem: value.imagemDriveId || "",
        audio: value.audioDriveId || "",
        criado_em: iso(value.criadoEm),
        curtidas: Number(value.curtidas || 0),
        curti: dadosFeed.curtidas.has(`post__${snapshot.id}`),
        comentarios: Number(value.comentarios || 0),
        avatar: author && author.fotoDriveId || "",
        salvo: dadosFeed.salvos.has(snapshot.id),
        kind: "post"
    };
}

async function mapReview(snapshot, atual, dadosFeed) {
    const value = snapshot.data();
    const author = dadosFeed.autores.get(value.autorId);
    return {
        id: snapshot.id,
        usuario: value.autorUsuario,
        categoria: value.categoria,
        item_id: value.itemId,
        titulo: value.titulo,
        detalhe: value.detalhe || "",
        capa_url: value.capaUrl || "",
        nota: Number(value.nota),
        texto: value.texto || "",
        criado_em: iso(value.criadoEm),
        atualizado_em: iso(value.atualizadoEm),
        curtidas: Number(value.curtidas || 0),
        curti: dadosFeed.curtidas.has(`review__${snapshot.id}`),
        comentarios: Number(value.comentarios || 0),
        avatar: author && author.fotoDriveId || "",
        kind: "review"
    };
}

async function feed(d, atual) {
    const filtroUid = d.usuario ? await uidDoHandle(d.usuario) : null;
    if (d.usuario && !filtroUid) {
        return { ok: true, eu: atual.profile.usuario, posts: [], perfil: null };
    }
    const postFilters = [where("oculto", "==", false)];
    const reviewFilters = [where("oculto", "==", false)];
    if (filtroUid) {
        postFilters.push(where("autorId", "==", filtroUid));
        reviewFilters.push(where("autorId", "==", filtroUid));
    }
    const [posts, reviews] = await Promise.all([
        firestoreComEtapa_("posts", () => getDocs(query(collection(db, "posts"), ...postFilters, orderBy("criadoEm", "desc"), limit(50)))),
        firestoreComEtapa_("reviews", () => getDocs(query(collection(db, "reviews"), ...reviewFilters, orderBy("criadoEm", "desc"), limit(50))))
    ]);
    const refs = posts.docs.map(s => ({ kind: "post", snap: s, time: s.data().criadoEm?.toMillis?.() || 0 }))
        .concat(reviews.docs.map(s => ({ kind: "review", snap: s, time: s.data().criadoEm?.toMillis?.() || 0 })))
        .sort((a, b) => b.time - a.time).slice(0, 50);
    const dadosFeed = await prepararDadosFeed(refs, atual);
    const items = await Promise.all(refs.map(x => x.kind === "post"
        ? mapPost(x.snap, atual, dadosFeed)
        : mapReview(x.snap, atual, dadosFeed)));
    return {
        ok: true,
        eu: atual.profile.usuario,
        posts: items,
        perfil: filtroUid ? await perfilPublico(filtroUid, atual) : null
    };
}

function reviewQuery(d, uid) {
    const filters = [where("oculto", "==", false)];
    if (d.categoria) filters.push(where("categoria", "==", String(d.categoria)));
    if (d.item_id) filters.push(where("itemId", "==", String(d.item_id)));
    if (uid) filters.push(where("autorId", "==", uid));
    return query(collection(db, "reviews"), ...filters, orderBy("criadoEm", "desc"), limit(50));
}

async function listarReviews(d, atual) {
    const uid = d.usuario ? await uidDoHandle(d.usuario) : null;
    if (d.usuario && !uid) return { ok: true, eu: atual.profile.usuario, reviews: [], resumo: d.item_id ? { total: 0, media: 0 } : null };
    const consulta = reviewQuery(d, uid);
    const resumoPromise = d.item_id
        ? getAggregateFromServer(query(
            collection(db, "reviews"),
            where("oculto", "==", false),
            where("itemId", "==", String(d.item_id))
        ), { total: count(), media: average("nota") })
        : Promise.resolve(null);
    const [result, agregado] = await Promise.all([getDocs(consulta), resumoPromise]);
    const refs = result.docs.map(s => ({ kind: "review", snap: s }));
    const dadosFeed = await prepararDadosFeed(refs, atual);
    const reviews = await Promise.all(result.docs.map(s => mapReview(s, atual, dadosFeed)));
    let resumo = null;
    if (d.item_id) {
        const dados = agregado.data();
        const total = dados.total;
        const media = total ? Math.round(dados.media * 10) / 10 : 0;
        resumo = { total, media };
    }
    return { ok: true, eu: atual.profile.usuario, reviews, resumo };
}

async function alvoConteudo(id) {
    const pareceReview = String(id || "").includes("__");
    const buscarReview = async () => {
        try {
            const snapshot = await getDoc(doc(db, "reviews", id));
            return snapshot.exists() ? { colecao: "reviews", snapshot } : null;
        } catch (err) {
            return null;
        }
    };
    const buscarPost = async () => {
        try {
            const snapshot = await getDoc(doc(db, "posts", id));
            return snapshot.exists() ? { colecao: "posts", snapshot } : null;
        } catch (err) {
            return null;
        }
    };
    if (pareceReview) {
        const review = await buscarReview();
        if (review) return review;
    }
    const post = await buscarPost();
    if (post) return post;
    return pareceReview ? null : await buscarReview();
}

async function alternarCurtida(id, atual) {
    const alvo = await alvoConteudo(String(id || ""));
    if (!alvo) return falha("Publicação não encontrada.");
    const likeRef = doc(db, alvo.colecao, alvo.snapshot.id, "curtidas", atual.user.uid);
    const like = await getDoc(likeRef);
    const parentRef = doc(db, alvo.colecao, alvo.snapshot.id);
    const batch = writeBatch(db);
    if (like.exists()) {
        batch.delete(likeRef);
        batch.update(parentRef, { curtidas: increment(-1) });
    } else {
        batch.set(likeRef, {
            autorId: atual.user.uid,
            alvoKey: `${alvo.colecao === "posts" ? "post" : "review"}__${alvo.snapshot.id}`,
            criadoEm: serverTimestamp()
        });
        batch.update(parentRef, { curtidas: increment(1) });
    }
    await batch.commit();
    return { ok: true, curti: !like.exists() };
}

function idComentario(comentario) {
    try {
        const ref = JSON.parse(String(comentario || ""));
        if (ref && ["posts", "reviews"].includes(ref.colecao) && ref.pai && ref.id) return ref;
    } catch (err) {}
    return null;
}

function idComentarioTela(colecao, pai, id) {
    return JSON.stringify({ colecao, pai, id });
}

async function listarComentarios(id, atual) {
    const alvo = await alvoConteudo(String(id || ""));
    if (!alvo) return falha("Publicação não encontrada.");
    const comentarioRef = collection(db, alvo.colecao, alvo.snapshot.id, "comentarios");
    const result = await getDocs(query(comentarioRef, orderBy("criadoEm", "asc")));
    const autorPai = alvo.snapshot.data().autorId;
    return {
        ok: true,
        comentarios: result.docs.map(s => ({
            id: idComentarioTela(alvo.colecao, alvo.snapshot.id, s.id),
            usuario: s.data().autorUsuario,
            texto: s.data().texto,
            pode: s.data().autorId === atual.user.uid || autorPai === atual.user.uid
        }))
    };
}

async function criarComentario(d, atual) {
    const alvo = await alvoConteudo(String(d.post_id || ""));
    if (!alvo) return falha("Publicação não encontrada.");
    const texto = String(d.texto || "").trim().slice(0, 300);
    if (!texto) return falha("Escreva algo antes de enviar.");
    const parentId = alvo.snapshot.id;
    const commentRef = doc(collection(db, alvo.colecao, parentId, "comentarios"));
    const parentRef = doc(db, alvo.colecao, parentId);
    const payload = {
        postId: alvo.colecao === "posts" ? parentId : "",
        reviewId: alvo.colecao === "reviews" ? parentId : "",
        autorId: atual.user.uid,
        autorUsuario: atual.profile.usuario,
        texto,
        criadoEm: serverTimestamp()
    };
    const batch = writeBatch(db);
    batch.set(commentRef, payload);
    batch.update(parentRef, { comentarios: increment(1), ultimaComentarioId: commentRef.id });
    await batch.commit();
    return { ok: true, comentario: { id: idComentarioTela(alvo.colecao, parentId, commentRef.id), usuario: atual.profile.usuario, texto, pode: true } };
}

async function apagarComentario(d) {
    const ref = idComentario(d.comentario_id);
    if (!ref) return falha("Comentário não encontrado.");
    const commentRef = doc(db, ref.colecao, ref.pai, "comentarios", ref.id);
    const comment = await getDoc(commentRef);
    if (!comment.exists()) return falha("Comentário não encontrado.");
    const parentRef = doc(db, ref.colecao, ref.pai);
    const batch = writeBatch(db);
    batch.delete(commentRef);
    batch.update(parentRef, { comentarios: increment(-1), ultimaComentarioId: ref.id });
    await batch.commit();
    return { ok: true };
}

async function salvarPost(d, atual) {
    const postId = String(d.post_id || "");
    const post = await getDoc(doc(db, "posts", postId));
    if (!post.exists() || !post.data().audioDriveId) return falha("Só dá para salvar posts com música.");
    const savedRef = doc(db, "usuarios", atual.user.uid, "salvas", postId);
    const saved = await getDoc(savedRef);
    if (saved.exists()) {
        await deleteDoc(savedRef);
        return { ok: true, salvo: false };
    }
    await setDoc(savedRef, { criadoEm: serverTimestamp() });
    return { ok: true, salvo: true };
}

async function postar(d, atual) {
    if (!d.imagem && !d.audio) return falha("Escolha uma foto, uma música ou as duas.");
    const titulo = String(d.titulo || "").trim().slice(0, 60);
    if (d.audio && !titulo) return falha("Dê um título para a música.");
    let imagem = { driveId: "", url: "" }, audio = { driveId: "", url: "" };
    const uploads = [];
    const limparUploads = async () => {
        await Promise.all(uploads.map(item => chamarAppsScript("descartarUploadFirebase", { driveId: item.driveId }, atual.user).catch(() => null)));
    };
    if (d.imagem) {
        imagem = await chamarAppsScript("uploadArquivoFirebase", {
            tipo: "imagem", base64: d.imagem, mime: d.imagem_mime
        }, atual.user);
        if (!imagem.ok) return imagem;
        uploads.push(imagem);
    }
    if (d.audio) {
        audio = await chamarAppsScript("uploadArquivoFirebase", {
            tipo: "audio", base64: d.audio, mime: d.audio_mime
        }, atual.user);
        if (!audio.ok) { await limparUploads(); return audio; }
        uploads.push(audio);
    }
    const tipo = imagem.driveId && audio.driveId ? "foto+musica" : audio.driveId ? "musica" : "foto";
    const postRef = doc(collection(db, "posts"));
    try {
        await setDoc(postRef, {
            autorId: atual.user.uid,
            autorUsuario: atual.profile.usuario,
            tipo,
            titulo,
            legenda: String(d.legenda || "").trim().slice(0, 200),
            imagemDriveId: imagem.driveId || "",
            imagemUrl: imagem.url || "",
            audioDriveId: audio.driveId || "",
            criadoEm: serverTimestamp(),
            curtidas: 0,
            comentarios: 0,
            ultimaComentarioId: "",
            oculto: false,
            denuncias: 0
        });
    } catch (err) {
        await limparUploads();
        throw err;
    }
    return { ok: true, id: postRef.id };
}

function normalizar(texto) {
    return String(texto || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");
}

async function postarReview(d, atual) {
    const categoria = String(d.categoria || "");
    if (!["filme", "musica", "album"].includes(categoria)) return falha("Categoria inválida.");
    const titulo = String(d.titulo || "").trim().slice(0, 120);
    const detalhe = String(d.detalhe || "").trim().slice(0, 120);
    if (!titulo) return falha("Escolha ou escreva o título.");
    const nota = Number(d.nota);
    if (!(nota >= 0.5 && nota <= 5) || (nota * 2) % 1 !== 0) return falha("Nota inválida.");
    let itemId = String(d.item_id || "");
    if (!itemId) itemId = "manual:" + categoria + ":" + normalizar(titulo + detalhe);
    if (!/^(filme:tmdb|album:apple|musica:apple):\d+$/.test(itemId) &&
        !new RegExp("^manual:" + categoria + ":[a-z0-9]+$").test(itemId)) return falha("Item inválido.");
    const capa = String(d.capa_url || "");
    const capaPermitida = !capa || /^https:\/\/(image\.tmdb\.org|([a-z0-9-]+\.)*mzstatic\.com)\//.test(capa);
    const reviewId = atual.user.uid + "__" + itemId;
    const ref = doc(db, "reviews", reviewId);
    const existing = await getDoc(ref);
    const text = String(d.texto || "").trim().slice(0, 1500);
    const payload = {
        autorId: atual.user.uid,
        autorUsuario: atual.profile.usuario,
        categoria,
        itemId,
        titulo,
        detalhe,
        capaUrl: capaPermitida ? capa : "",
        nota,
        texto: text,
        atualizadoEm: serverTimestamp()
    };
    if (existing.exists()) {
        await updateDoc(ref, payload);
        return { ok: true, atualizada: true };
    }
    await setDoc(ref, {
        ...payload,
        criadoEm: serverTimestamp(),
        curtidas: 0,
        comentarios: 0,
        ultimaComentarioId: "",
        oculto: false,
        denuncias: 0
    });
    return { ok: true, atualizada: false };
}

async function apagarReview(d, atual) {
    const ref = doc(db, "reviews", String(d.review_id || ""));
    const review = await getDoc(ref);
    if (!review.exists() || review.data().autorId !== atual.user.uid) return falha("Você só pode apagar as suas reviews.");
    const [likes, comments] = await Promise.all([
        getDocs(collection(db, "reviews", ref.id, "curtidas")),
        getDocs(collection(db, "reviews", ref.id, "comentarios"))
    ]);
    if (likes.size + comments.size > 498) return falha("Esta review tem interações demais para apagar com segurança. Peça ajuda ao administrador.");
    const batch = writeBatch(db);
    likes.docs.forEach(s => batch.delete(s.ref));
    comments.docs.forEach(s => batch.delete(s.ref));
    batch.delete(ref);
    await batch.commit();
    return { ok: true };
}

async function salvarPerfil(d, atual) {
    const profileRef = doc(db, "usuarios", atual.user.uid);
    let fotoDriveId = atual.profile.fotoDriveId || "";
    let fotoUrl = atual.profile.fotoUrl || "";
    const fotoAntiga = fotoDriveId;
    let uploadNovo = "";
    if (d.remover_foto) { fotoDriveId = ""; fotoUrl = ""; }
    if (d.foto) {
        const uploaded = await chamarAppsScript("uploadArquivoFirebase", {
            tipo: "avatar", base64: d.foto, mime: "image/jpeg"
        }, atual.user);
        if (!uploaded.ok) return uploaded;
        fotoDriveId = uploaded.driveId;
        fotoUrl = uploaded.url;
        uploadNovo = uploaded.driveId;
    }
    const favoritos = (Array.isArray(d.favoritos) ? d.favoritos : []).slice(0, 4).map(item => ({
        categoria: String(item.categoria || ""),
        itemId: String(item.item_id || ""),
        titulo: String(item.titulo || "").slice(0, 120),
        detalhe: String(item.detalhe || "").slice(0, 120),
        capaUrl: String(item.capa_url || "")
    }));
    try {
        await updateDoc(profileRef, {
            nome: String(d.nome || "").trim().slice(0, 40) || atual.profile.usuario,
            bio: String(d.bio || "").trim().slice(0, 160),
            fotoDriveId,
            fotoUrl,
            cor: String(d.cor || "laranja"),
            fixadaId: String(d.fixada_id || ""),
            favoritos
        });
    } catch (err) {
        if (uploadNovo) await chamarAppsScript("descartarUploadFirebase", { driveId: uploadNovo }, atual.user).catch(() => null);
        throw err;
    }
    profileCache.delete(atual.user.uid);
    if (fotoAntiga && fotoAntiga !== fotoDriveId) {
        await chamarAppsScript("descartarUploadFirebase", { driveId: fotoAntiga }, atual.user).catch(() => null);
    }
    return { ok: true };
}

async function listarPlaylists(d, atual) {
    const uid = d.usuario ? await uidDoHandle(d.usuario) : atual.user.uid;
    if (!uid) return { ok: true, usuario: String(d.usuario || ""), souDono: false, playlists: [] };
    const souDono = uid === atual.user.uid;
    const filters = [where("donoId", "==", uid)];
    if (!souDono) filters.push(where("publica", "==", true));
    const [playlistsSnap, savedCount] = await Promise.all([
        getDocs(query(collection(db, "playlists"), ...filters, orderBy("criadoEm", "asc"))),
        getCountFromServer(collection(db, "usuarios", uid, "salvas"))
    ]);
    const playlists = [{ id: "salvas", nome: "Salvas", publica: true, total: savedCount.data().count, capa: "" }];
    const details = await mapInBatches(playlistsSnap.docs, async snapshot => {
        const itemsRef = collection(db, "playlists", snapshot.id, "itens");
        const [total, cover] = await Promise.all([
            getCountFromServer(itemsRef),
            getDocs(query(itemsRef, where("capaUrl", "!=", ""), limit(1)))
        ]);
        const value = snapshot.data();
        return {
            id: snapshot.id, nome: value.nome, publica: value.publica === true,
            total: total.data().count,
            capa: cover.empty ? "" : cover.docs[0].data().capaUrl
        };
    }, 5);
    playlists.push(...details);
    return { ok: true, usuario: (await perfilDoUid(uid))?.usuario || "", souDono, playlists };
}

async function listarItensPlaylist(d, atual) {
    const id = String(d.playlist_id || "");
    const ownerUid = d.usuario ? await uidDoHandle(d.usuario) : atual.user.uid;
    if (id === "salvas") {
        if (!ownerUid) return falha("Perfil não encontrado.");
        const ownerProfile = await perfilDoUid(ownerUid);
        if (!ownerProfile) return falha("Perfil não encontrado.");
        const saved = await getDocs(query(collection(db, "usuarios", ownerUid, "salvas"), orderBy("criadoEm", "desc")));
        const posts = (await mapInBatches(saved.docs, s => getDoc(doc(db, "posts", s.id))))
            .filter(post => post.exists() && post.data().audioDriveId && post.data().oculto !== true);
        const items = posts.map(itemPostPlaylist);
        return {
            ok: true,
            playlist: { id, nome: "Salvas", publica: true, dono: ownerProfile.usuario, souDono: ownerUid === atual.user.uid, total: items.length },
            itens: items
        };
    }
    const playlistRef = doc(db, "playlists", id);
    const playlistSnap = await getDoc(playlistRef);
    if (!playlistSnap.exists()) return falha("Playlist não encontrada.");
    const playlist = playlistSnap.data();
    const souDono = playlist.donoId === atual.user.uid;
    if (!souDono && playlist.publica !== true) return falha("Esta playlist é privada.");
    const docs = await getDocs(query(collection(db, "playlists", id, "itens"), orderBy("criadoEm", "asc")));
    const itens = (await mapInBatches(docs.docs, async item => {
        const data = item.data();
        if (data.tipo === "post") {
            const post = await getDoc(doc(db, "posts", data.ref));
            if (post.exists() && post.data().audioDriveId && post.data().oculto !== true) return itemPostPlaylist(post);
        } else {
            return { tipo: "apple", ref: data.ref, titulo: data.titulo, detalhe: data.detalhe || "", capa_url: data.capaUrl || "", audio_id: "", preview_url: data.previewUrl || "" };
        }
        return null;
    })).filter(Boolean);
    return {
        ok: true,
        playlist: { id, nome: playlist.nome, publica: playlist.publica, dono: playlist.donoUsuario, souDono, total: itens.length },
        itens
    };
}

function itemPostPlaylist(snapshot) {
    const post = snapshot.data();
    return {
        tipo: "post", ref: snapshot.id, titulo: post.titulo || "",
        detalhe: "@" + (post.autorUsuario || ""),
        capa_url: post.imagemUrl || "", audio_id: post.audioDriveId || "", preview_url: ""
    };
}

async function criarPlaylist(d, atual) {
    const nome = String(d.nome || "").trim().slice(0, 60);
    if (!nome) return falha("Dê um nome para a playlist.");
    const mine = await getDocs(query(collection(db, "playlists"), where("donoId", "==", atual.user.uid), limit(30)));
    if (mine.size >= 30) return falha("Limite de 30 playlists.");
    const ref = doc(collection(db, "playlists"));
    await setDoc(ref, {
        donoId: atual.user.uid,
        donoUsuario: atual.profile.usuario,
        nome,
        publica: d.publica === true,
        criadoEm: serverTimestamp()
    });
    return { ok: true, id: ref.id };
}

async function editarPlaylist(d, atual) {
    const ref = doc(db, "playlists", String(d.playlist_id || ""));
    const snapshot = await getDoc(ref);
    if (!snapshot.exists() || snapshot.data().donoId !== atual.user.uid) return falha("Playlist não encontrada.");
    const nome = String(d.nome || "").trim().slice(0, 60);
    if (!nome) return falha("Dê um nome para a playlist.");
    await updateDoc(ref, { nome, publica: d.publica === true });
    return { ok: true };
}

async function excluirPlaylist(d, atual) {
    const ref = doc(db, "playlists", String(d.playlist_id || ""));
    const snapshot = await getDoc(ref);
    if (!snapshot.exists() || snapshot.data().donoId !== atual.user.uid) return falha("Playlist não encontrada.");
    const items = await getDocs(collection(db, "playlists", ref.id, "itens"));
    if (items.size > 498) return falha("Esta playlist tem itens demais para excluir em uma única operação.");
    const batch = writeBatch(db);
    items.docs.forEach(item => batch.delete(item.ref));
    batch.delete(ref);
    await batch.commit();
    return { ok: true };
}

async function playlistsParaPost(d, atual) {
    const postId = String(d.post_id || "");
    const post = await getDoc(doc(db, "posts", postId));
    if (!post.exists() || !post.data().audioDriveId) return falha("Só dá para adicionar posts com música.");
    const savedRef = doc(db, "usuarios", atual.user.uid, "salvas", postId);
    const [saved, playlists] = await Promise.all([
        getDoc(savedRef),
        getDocs(query(collection(db, "playlists"), where("donoId", "==", atual.user.uid), orderBy("criadoEm", "asc")))
    ]);
    const result = [{ id: "salvas", nome: "Salvas", tem: saved.exists() }];
    for (const pl of playlists.docs) {
        const item = await getDoc(doc(db, "playlists", pl.id, "itens", "post__" + postId));
        result.push({ id: pl.id, nome: pl.data().nome, tem: item.exists() });
    }
    return { ok: true, playlists: result };
}

async function alternarPlaylistPost(d, atual) {
    const playlistId = String(d.playlist_id || "");
    if (playlistId === "salvas") return await salvarPost({ post_id: d.post_id }, atual).then(r => r.ok ? { ok: true, tem: r.salvo } : r);
    const playlistRef = doc(db, "playlists", playlistId);
    const playlist = await getDoc(playlistRef);
    if (!playlist.exists() || playlist.data().donoId !== atual.user.uid) return falha("Playlist não encontrada.");
    const postId = String(d.post_id || "");
    const post = await getDoc(doc(db, "posts", postId));
    if (!post.exists() || !post.data().audioDriveId) return falha("Só dá para adicionar posts com música.");
    const itemRef = doc(db, "playlists", playlistId, "itens", "post__" + postId);
    const item = await getDoc(itemRef);
    if (item.exists()) {
        await deleteDoc(itemRef);
        return { ok: true, tem: false };
    }
    const data = post.data();
    await setDoc(itemRef, {
        tipo: "post", ref: postId, titulo: data.titulo || "", detalhe: "@" + data.autorUsuario,
        capaUrl: data.imagemUrl || "", previewUrl: "", criadoEm: serverTimestamp()
    });
    return { ok: true, tem: true };
}

async function adicionarMusica(d, atual) {
    const playlistId = String(d.playlist_id || "");
    const playlist = await getDoc(doc(db, "playlists", playlistId));
    if (!playlist.exists() || playlist.data().donoId !== atual.user.uid) return falha("Use uma das suas playlists.");
    const item = d.item || {};
    if (!/^musica:apple:\d+$/.test(String(item.item_id || ""))) return falha("Música inválida.");
    if (!/^https:\/\/([a-z0-9-]+\.)*(mzstatic\.com|apple\.com)\//.test(String(item.preview_url || ""))) return falha("Esta música não tem prévia disponível.");
    const id = "apple__" + item.item_id;
    const ref = doc(db, "playlists", playlistId, "itens", id);
    if ((await getDoc(ref)).exists()) return falha("Essa música já está na playlist.");
    await setDoc(ref, {
        tipo: "apple", ref: item.item_id, titulo: String(item.titulo || "").slice(0, 120),
        detalhe: String(item.detalhe || "").slice(0, 120), capaUrl: String(item.capa_url || ""),
        previewUrl: item.preview_url, criadoEm: serverTimestamp()
    });
    return { ok: true };
}

async function removerItemPlaylist(d, atual) {
    if (String(d.playlist_id) === "salvas") {
        const ref = doc(db, "usuarios", atual.user.uid, "salvas", String(d.ref || ""));
        if ((await getDoc(ref)).exists()) await deleteDoc(ref);
        return { ok: true };
    }
    const playlistId = String(d.playlist_id || "");
    const playlist = await getDoc(doc(db, "playlists", playlistId));
    if (!playlist.exists() || playlist.data().donoId !== atual.user.uid) return falha("Playlist não encontrada.");
    const items = await getDocs(collection(db, "playlists", playlistId, "itens"));
    const item = items.docs.find(s => s.data().ref === String(d.ref || ""));
    if (item) await deleteDoc(item.ref);
    return { ok: true };
}

async function playlistSalvas(d, atual) {
    const ownerUid = d.usuario ? await uidDoHandle(d.usuario) : atual.user.uid;
    if (!ownerUid) return { ok: true, eu: atual.profile.usuario, posts: [], perfil: null };
    const owner = await perfilDoUid(ownerUid);
    if (!owner) return { ok: true, eu: atual.profile.usuario, posts: [], perfil: null };
    const saved = await getDocs(query(collection(db, "usuarios", ownerUid, "salvas"), orderBy("criadoEm", "desc"), limit(50)));
    const posts = (await mapInBatches(saved.docs, item => getDoc(doc(db, "posts", item.id))))
        .filter(post => post.exists() && post.data().audioDriveId && post.data().oculto !== true);
    const refs = posts.map(snap => ({ kind: "post", snap }));
    const dadosFeed = await prepararDadosFeed(refs, atual);
    const mappedPosts = await Promise.all(posts.map(post => mapPost(post, atual, dadosFeed)));
    return {
        ok: true, eu: atual.profile.usuario, posts: mappedPosts,
        perfil: d.usuario ? await perfilPublico(ownerUid, atual) : null
    };
}

async function tocarAudio(d, atual) {
    return await chamarAppsScript("baixarAudioFirebase", { postId: String(d.post_id || "") }, atual.user);
}

export async function chamar(dados) {
    try {
        const atual = await sessao();
        if (!atual) return falha("Sessão não encontrada ou cadastro ainda não concluído. Entre novamente.");
        if (dados.acao === "eu") return { ok: true, usuario: atual.profile.usuario, nome: atual.profile.nome || atual.profile.usuario };
        if (dados.acao === "feed") return await feed(dados, atual);
        if (dados.acao === "playlist") return await playlistSalvas(dados, atual);
        if (dados.acao === "reviews") return await listarReviews(dados, atual);
        if (dados.acao === "buscarItem") return await chamarAppsScript("buscarItemFirebase", dados, atual.user);
        if (dados.acao === "curtir") return await alternarCurtida(dados.post_id, atual);
        if (dados.acao === "comentarios") return await listarComentarios(dados.post_id, atual);
        if (dados.acao === "comentar") return await criarComentario(dados, atual);
        if (dados.acao === "apagarComentario") return await apagarComentario(dados);
        if (dados.acao === "salvar") return await salvarPost(dados, atual);
        if (dados.acao === "apagar") return await chamarAppsScript("apagarPostFirebase", { postId: String(dados.post_id || "") }, atual.user);
        if (dados.acao === "baixarAudio") return await tocarAudio(dados, atual);
        if (dados.acao === "postar") return await postar(dados, atual);
        if (dados.acao === "postarReview") return await postarReview(dados, atual);
        if (dados.acao === "apagarReview") return await apagarReview(dados, atual);
        if (dados.acao === "salvarPerfil") return await salvarPerfil(dados, atual);
        if (dados.acao === "playlists") return await listarPlaylists(dados, atual);
        if (dados.acao === "playlistItens") return await listarItensPlaylist(dados, atual);
        if (dados.acao === "criarPlaylist") return await criarPlaylist(dados, atual);
        if (dados.acao === "editarPlaylist") return await editarPlaylist(dados, atual);
        if (dados.acao === "excluirPlaylist") return await excluirPlaylist(dados, atual);
        if (dados.acao === "playlistsParaPost") return await playlistsParaPost(dados, atual);
        if (dados.acao === "alternarPlaylistPost") return await alternarPlaylistPost(dados, atual);
        if (dados.acao === "adicionarMusica") return await adicionarMusica(dados, atual);
        if (dados.acao === "removerItemPlaylist") return await removerItemPlaylist(dados, atual);
        return falha("Esta ação ainda não foi migrada para o Firebase.");
    } catch (err) {
        if (err && err.code === "permission-denied") return falha("O Firestore negou a consulta de " + String(err.etapa || "dados") + ".");
        if (err && err.code === "failed-precondition") return falha("A consulta de " + String(err.etapa || "dados") + " precisa de um índice do Firestore.");
        return falha("Não foi possível carregar os dados. Tente novamente.");
    }
}

async function chamarAppsScript(acao, dados, user) {
    const endpoint = window.INDEX_API_URL;
    if (!endpoint) return falha("Endpoint do Apps Script não configurado.");
    const idToken = await user.getIdToken();
    const controller = new AbortController();
    const acoesLongas = ["uploadArquivoFirebase", "baixarAudioFirebase", "apagarPostFirebase", "descartarUploadFirebase"];
    const acoesComEscrita = ["uploadArquivoFirebase", "apagarPostFirebase", "descartarUploadFirebase", "provisionarPerfilFirebase"];
    const timeoutMs = acoesLongas.includes(acao) ? 60000 : 20000;
    const mensagemTimeout = acoesComEscrita.includes(acao)
        ? "A resposta demorou e a ação pode ter sido concluída. Atualize a tela antes de tentar novamente."
        : "O serviço demorou para responder. Verifique sua conexão e tente novamente.";
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(endpoint, {
            method: "POST",
            body: JSON.stringify({ ...dados, acao, idToken }),
            signal: controller.signal
        });
        if (!response.ok) return falha(acoesComEscrita.includes(acao)
            ? "Não foi possível confirmar o resultado da ação. Atualize a tela antes de tentar novamente."
            : "O serviço está indisponível no momento. Tente novamente.");
        return await response.json();
    } catch (err) {
        if (err && err.name === "AbortError") return falha(mensagemTimeout);
        throw err;
    } finally {
        clearTimeout(timeout);
    }
}

async function chamarEndpointMigracao(acao, dados = {}, user = null) {
    const endpoint = window.INDEX_MIGRATION_API_URL;
    if (!endpoint) return falha("O servidor de migração de homologação ainda não está configurado.");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
        const body = { ...dados, acao };
        if (user) body.idToken = await user.getIdToken(acao === "finalizarMigracaoConta");
        const response = await fetch(endpoint, {
            method: "POST",
            body: JSON.stringify(body),
            signal: controller.signal
        });
        if (!response.ok) return falha("O servidor de migração está indisponível. Tente novamente.");
        return await response.json();
    } catch (err) {
        if (err && err.name === "AbortError") return falha("A validação demorou demais. Tente novamente.");
        return falha("Não foi possível conectar ao servidor de migração. Tente novamente.");
    } finally {
        clearTimeout(timeout);
    }
}

export async function migrarContaAntiga(dados) {
    const email = String(dados.email || "").trim().toLowerCase();
    const usuario = String(dados.usuario || "").trim().toLowerCase();
    const senha = String(dados.senha || "");
    if (!email || !usuario || !senha) return falha("Preencha o e-mail, o usuário antigo e a senha.");

    let user = auth.currentUser;
    if (user && String(user.email || "").toLowerCase() !== email) {
        return falha("Saia da outra conta antes de associar esta conta antiga.");
    }

    const validacao = await chamarEndpointMigracao("validarContaLegada", { usuario, senha });
    if (!validacao.ok) return validacao;

    try {
        if (!user) {
            try {
                user = (await createUserWithEmailAndPassword(auth, email, senha)).user;
            } catch (err) {
                if (err && err.code === "auth/email-already-in-use") {
                    user = (await signInWithEmailAndPassword(auth, email, senha)).user;
                } else {
                    return falha(mensagemAuth(err));
                }
            }
        }
        if (String(user.email || "").toLowerCase() !== email) return falha("Entre com o e-mail informado para esta conta.");

        await reload(user);
        if (!user.emailVerified) {
            await sendEmailVerification(user);
            return falha("Enviamos um link para confirmar esse e-mail. Depois de confirmar, volte aqui e conclua a associação.");
        }

        const pendente = await chamarEndpointMigracao("iniciarMigracaoConta", { email, usuario, senha });
        if (!pendente.ok) return pendente;
        const resultado = await chamarEndpointMigracao("finalizarMigracaoConta", { ticket: pendente.ticket }, user);
        if (!resultado.ok) return resultado;

        profileCache.clear();
        const perfil = await perfilDoUid(user.uid, true);
        return { ok: true, usuario: perfil ? perfil.usuario : resultado.usuario };
    } catch (err) {
        return falha(mensagemAuth(err));
    }
}

export async function entrar(email, senha) {
    try {
        const credential = await signInWithEmailAndPassword(auth, String(email || "").trim(), String(senha || ""));
        const profile = await perfilDoUid(credential.user.uid, true);
        if (!profile) return falha("Esta conta ainda não tem perfil. Alterne para criar conta e informe o convite correto.");
        return { ok: true, usuario: profile.usuario };
    } catch (err) {
        return falha(mensagemAuth(err));
    }
}

export async function cadastrarConta(dados) {
    const email = String(dados.email || "").trim();
    const senha = String(dados.senha || "");
    let user = auth.currentUser;
    if (user && String(user.email || "").toLowerCase() !== email.toLowerCase()) {
        return falha("Saia da outra conta antes de criar uma nova.");
    }
    try {
        if (!user) {
            try {
                user = (await createUserWithEmailAndPassword(auth, email, senha)).user;
            } catch (err) {
                if (err && err.code === "auth/email-already-in-use") {
                    user = (await signInWithEmailAndPassword(auth, email, senha)).user;
                } else {
                    return falha(mensagemAuth(err));
                }
            }
        }
        const result = await chamarAppsScript("provisionarPerfilFirebase", {
            usuario: String(dados.usuario || "").trim().toLowerCase(),
            nome: String(dados.nome || "").trim(),
            convite: String(dados.convite || "")
        }, user);
        if (!result.ok) return result;
        profileCache.set(user.uid, { ...(await perfilDoUid(user.uid, true)), usuario: result.usuario });
        return result;
    } catch (err) {
        return falha(mensagemAuth(err));
    }
}

export async function redefinirSenha(email) {
    try {
        await sendPasswordResetEmail(auth, String(email || "").trim());
        return { ok: true };
    } catch (err) {
        return falha(mensagemAuth(err));
    }
}

export async function sair() {
    await signOut(auth);
    profileCache.clear();
}

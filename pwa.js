// Registra o service worker e troca a página quando uma versão nova assumir
// o controle, evitando misturar HTML antigo com arquivos novos do PWA.
if ("serviceWorker" in navigator) {
    let controladorAnterior = navigator.serviceWorker.controller;

    navigator.serviceWorker.addEventListener("controllerchange", () => {
        const controladorAtual = navigator.serviceWorker.controller;
        const substituirPagina = Boolean(controladorAnterior && controladorAtual && controladorAtual !== controladorAnterior);
        controladorAnterior = controladorAtual;
        if (substituirPagina) window.location.reload();
    });

    window.addEventListener("load", async () => {
        try {
            const registro = await navigator.serviceWorker.register("sw.js", { updateViaCache: "none" });
            await registro.update();
        } catch (erro) {}
    });
}

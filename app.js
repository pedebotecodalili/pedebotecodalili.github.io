/* Pede Boteco da LiLi — página de pedidos do cliente.
 * Lê o cardápio publicado pelo app da Lili e grava o pedido na coleção "pedidos".
 * Abra com ?demo no fim do endereço para ver a página com dados de exemplo, sem Firebase. */
(function () {
  "use strict";

  var CATEGORIAS = ["Cervejas", "Refrigerantes e sucos", "Águas", "Destilados e drinks",
    "Lanches", "Porções", "Sinuca e jogos", "Outros"];
  var ICONES = { "Cervejas": "🍺", "Refrigerantes e sucos": "🥤", "Águas": "💧", "Destilados e drinks": "🥃",
    "Lanches": "🍔", "Porções": "🍟", "Sinuca e jogos": "🎱", "Outros": "🛒" };
  var FORMAS = { dinheiro: "💵 Dinheiro", pix: "⚡ Pix na entrega", cartao: "💳 Cartão na entrega" };

  var cfg = window.FIREBASE_CONFIG || {};
  var DEMO = /[?&]demo/.test(location.search);
  var SEM_CONFIG = !cfg.apiKey || String(cfg.apiKey).indexOf("COLE_AQUI") >= 0;

  var db = null, auth = null, uid = null;
  var config = null;            // delivery/config
  var produtos = [];            // cardapio_delivery
  var sacola = {};              // id -> qtd
  var filtro = null;
  var pararPedido = null;
  var local = null;             // localização do cliente (opcional), ajuda o motoboy

  // ---------- utilidades ----------
  function $(id) { return document.getElementById(id); }
  function moeda(v) { return "R$ " + (Math.round(v * 100) / 100).toFixed(2).replace(".", ","); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function ler(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function digitos(s) { return String(s || "").replace(/\D/g, ""); }
  function telefone(d) {
    return d.length === 11 ? "(" + d.slice(0, 2) + ") " + d.slice(2, 7) + "-" + d.slice(7)
      : d.length === 10 ? "(" + d.slice(0, 2) + ") " + d.slice(2, 6) + "-" + d.slice(6) : d;
  }
  function num(v, padrao) { return typeof v === "number" && isFinite(v) ? v : padrao; }

  function produto(id) {
    for (var i = 0; i < produtos.length; i++) if (produtos[i].id === id) return produtos[i];
    return null;
  }
  function itensSacola() {
    var l = [];
    Object.keys(sacola).forEach(function (id) {
      var p = produto(id);
      if (p && !p.esgotado && sacola[id] > 0) l.push({ p: p, qtd: sacola[id] });
    });
    return l;
  }
  function subtotal() {
    return itensSacola().reduce(function (s, i) { return s + i.p.preco * i.qtd; }, 0);
  }
  var OUTRO = "__outro__";
  // Bairros atendidos com a taxa de cada um (definidos pelo boteco no app)
  function bairros() {
    var l = config && Array.isArray(config.bairros) ? config.bairros.filter(function (b) {
      return b && typeof b.nome === "string" && typeof b.taxa === "number";
    }) : [];
    return l.sort(function (a, b) { return a.nome.localeCompare(b.nome, "pt-BR"); });
  }
  function porBairro() { return bairros().length > 0; }
  function acharBairro(nome) {
    var l = bairros();
    for (var i = 0; i < l.length; i++) if (l[i].nome === nome) return l[i];
    return null;
  }
  // Taxa de entrega: pelo bairro escolhido (null = ainda não escolheu) ou o valor único antigo
  function taxa(nomeBairro) {
    if (!config) return 0;
    if (!porBairro()) return num(config.taxaEntrega, 0);
    if (nomeBairro === undefined) { var el = $("f_bairro"); nomeBairro = el ? el.value : ""; }
    var b = acharBairro(nomeBairro);
    return b ? b.taxa : null;
  }
  function minimo() { return config ? num(config.pedidoMinimo, 0) : 0; }
  function aberto() { return !!(config && config.aberto); }

  // ---------- cabeçalho ----------
  function mostrarStatus() {
    var st = $("status");
    st.className = "status " + (aberto() ? "aberto" : "fechado");
    st.querySelector("span").textContent = !config ? "Carregando..." : aberto() ? "Aberto para pedidos" : "Fechado agora";

    var infos = [];
    if (config) {
      if (porBairro()) {
        var menor = Math.min.apply(null, bairros().map(function (b) { return b.taxa; }));
        infos.push("Entrega a partir de <b>" + moeda(menor) + "</b>");
      } else {
        infos.push("Entrega <b>" + (taxa() > 0 ? moeda(taxa()) : "grátis") + "</b>");
      }
      if (minimo() > 0) infos.push("Pedido mínimo <b>" + moeda(minimo()) + "</b>");
    }
    $("infos").innerHTML = infos.join(" · ");

    var aviso = "";
    if (config && !aberto())
      aviso = esc(config.mensagem || "O delivery está fechado no momento. Você pode olhar o cardápio e pedir quando abrir.");
    $("avisoTopo").innerHTML = aviso ? '<div class="aviso">' + aviso + "</div>" : "";

    var zap = config ? digitos(config.whatsapp).replace(/^55/, "") : "";
    $("contato").innerHTML = zap.length >= 10
      ? '<a class="zap" href="https://wa.me/55' + zap + '" target="_blank" rel="noopener">💬 WhatsApp</a>' +
        '<a href="tel:+55' + zap + '">📞 ' + telefone(zap) + "</a>" : "";
    $("rodapeZap").innerHTML = zap.length >= 10
      ? 'Dúvidas? <a href="https://wa.me/55' + zap + '" target="_blank" rel="noopener">Fale no WhatsApp</a>' : "";
  }

  // ---------- cardápio ----------
  function mostrarCardapio() {
    var cats = [];
    produtos.forEach(function (p) { if (cats.indexOf(p.categoria) < 0) cats.push(p.categoria); });
    cats.sort(function (a, b) { return ordemCat(a) - ordemCat(b); });
    if (filtro && cats.indexOf(filtro) < 0) filtro = null;

    var nav = $("cats");
    nav.innerHTML = "";
    if (cats.length > 1) {
      nav.appendChild(botaoCat("Tudo", null));
      cats.forEach(function (c) { nav.appendChild(botaoCat((ICONES[c] || "") + " " + c, c)); });
    }

    var lista = $("lista");
    if (!produtos.length) {
      lista.innerHTML = '<div class="vazio">O cardápio ainda não foi publicado.<br>Volte daqui a pouco! 🍻</div>';
      return;
    }
    var html = "";
    cats.forEach(function (c) {
      if (filtro && filtro !== c) return;
      html += '<h2 class="cat">' + esc(c) + "</h2>";
      produtos.forEach(function (p) {
        if (p.categoria !== c) return;
        var q = sacola[p.id] || 0;
        var foto = p.foto
          ? ' style="background-image:url(data:image/jpeg;base64,' + p.foto.replace(/\s/g, "") + ')">'
          : ">" + (ICONES[p.categoria] || "🛒");
        html += '<div class="prod' + (p.esgotado ? " esgotado" : "") + '">' +
          '<div class="foto"' + foto + "</div>" +
          '<div class="info"><div class="nome">' + esc(p.nome) + '</div><div class="preco">' + moeda(p.preco) + "</div></div>" +
          '<div class="qtd">' +
          (q > 0 ? '<button data-menos="' + esc(p.id) + '" aria-label="Tirar um">−</button><span>' + q + "</span>" : "") +
          '<button class="mais" data-mais="' + esc(p.id) + '" aria-label="Adicionar"' + (p.esgotado ? " disabled" : "") + ">+</button>" +
          "</div></div>";
      });
    });
    lista.innerHTML = html;
  }

  function ordemCat(c) { var i = CATEGORIAS.indexOf(c); return i < 0 ? 99 : i; }

  function botaoCat(texto, cat) {
    var b = document.createElement("button");
    b.textContent = texto;
    if (filtro === cat) b.className = "ativa";
    b.onclick = function () { filtro = cat; mostrarCardapio(); window.scrollTo({ top: $("cats").offsetTop - 4, behavior: "smooth" }); };
    return b;
  }

  function mudar(id, delta) {
    var q = (sacola[id] || 0) + delta;
    if (q <= 0) delete sacola[id]; else sacola[id] = Math.min(q, 50);
    guardar("sacola", sacola);
    mostrarCardapio();
    mostrarBarra();
    if ($("painel").dataset.tipo === "sacola") abrirSacola(true);
  }

  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target.closest("[data-mais],[data-menos]") : null;
    if (!t) return;
    if (t.dataset.mais) mudar(t.dataset.mais, 1);
    if (t.dataset.menos) mudar(t.dataset.menos, -1);
  });

  function mostrarBarra() {
    var itens = itensSacola();
    var qtd = itens.reduce(function (s, i) { return s + i.qtd; }, 0);
    $("barra").hidden = qtd === 0;
    $("barraQtd").textContent = qtd + (qtd === 1 ? " item" : " itens");
    $("barraTotal").textContent = moeda(subtotal());
  }

  // ---------- painel ----------
  function abrirPainel(tipo, html) {
    $("painel").dataset.tipo = tipo;
    $("painelMiolo").innerHTML = '<button class="fechar" id="fecharPainel" aria-label="Fechar">✕</button>' + html;
    $("painel").style.display = "block";
    $("fundoPainel").style.display = "block";
    $("fecharPainel").onclick = fecharPainel;
  }
  function fecharPainel() {
    $("painel").style.display = "none";
    $("fundoPainel").style.display = "none";
    $("painel").dataset.tipo = "";
  }
  $("fundoPainel").onclick = fecharPainel;

  // ---------- sacola e dados de entrega ----------
  function abrirSacola(manterForm) {
    var antes = manterForm ? lerForm() : null;
    var itens = itensSacola();
    if (!itens.length) { fecharPainel(); return; }
    var cli = antes || ler("cliente") || {};
    var sub = subtotal(), tx = taxa(cli.bairro || ""), semBairro = tx === null;
    if (semBairro) tx = 0;

    var html = "<h3>Sua sacola</h3>";
    itens.forEach(function (i) {
      html += '<div class="linha"><span><span class="q">' + i.qtd + "x</span>" + esc(i.p.nome) + "</span>" +
        '<span class="qtd"><button data-menos="' + esc(i.p.id) + '">−</button><button class="mais" data-mais="' + esc(i.p.id) + '">+</button></span></div>';
    });
    html += '<div class="linha sub"><span>Produtos</span><span>' + moeda(sub) + "</span></div>" +
      '<div class="linha sub"><span>Taxa de entrega</span><span>' +
      (semBairro ? "escolha o bairro" : tx > 0 ? moeda(tx) : "Grátis") + "</span></div>" +
      '<div class="linha total"><span>Total</span><span>' + moeda(sub + tx) + "</span></div>";

    html += '<form id="form" autocomplete="on" novalidate>' +
      "<fieldset><legend>📍 Onde entregar</legend>" +
      campo("nome", "Seu nome", "text", cli.nome, 'autocomplete="name" maxlength="60"') +
      campo("telefone", "WhatsApp com DDD", "tel", cli.telefone, 'autocomplete="tel" inputmode="tel" maxlength="20"') +
      '<div class="duas">' + campo("endereco", "Rua", "text", cli.endereco, 'autocomplete="address-line1" maxlength="100"') +
      campo("numero", "Número", "text", cli.numero, 'maxlength="10"') + "</div>" +
      (porBairro() ? campoBairro(cli.bairro) : campo("bairro", "Bairro", "text", cli.bairro, 'maxlength="60"')) +
      campo("referencia", "Ponto de referência (opcional)", "text", cli.referencia, 'maxlength="100"') +
      '<button type="button" class="gps' + (local ? " ok" : "") + '" id="btnGps">' + textoGps() + "</button>" +
      "</fieldset>" +
      "<fieldset><legend>💰 Pagamento na entrega</legend><div class=\"formas\">" +
      forma("dinheiro", "💵", "Dinheiro", cli.forma) + forma("pix", "⚡", "Pix", cli.forma) + forma("cartao", "💳", "Cartão", cli.forma) +
      "</div>" +
      '<div id="trocoBox" style="margin-top:10px">' + campo("troco", "Troco para quanto? (deixe vazio se não precisar)", "number",
        cli.troco || "", 'inputmode="decimal" min="0" step="0.01"') + "</div>" +
      "</fieldset>" +
      "<fieldset><legend>📝 Observação (opcional)</legend>" +
      '<textarea id="f_obs" maxlength="200" placeholder="Ex.: cerveja bem gelada, sem cebola na porção...">' + esc(cli.obs || "") + "</textarea>" +
      "</fieldset>" +
      '<div class="erro" id="erroForm"></div>' +
      '<button class="principal" id="btnEnviar" type="submit">Fazer pedido' + (semBairro ? "" : " · " + moeda(sub + tx)) + "</button>" +
      '<div class="nota">Você paga na hora da entrega. O boteco confirma o pedido e você acompanha por aqui.</div>' +
      "</form>";

    var rolagem = manterForm ? $("painel").scrollTop : 0;
    abrirPainel("sacola", html);
    $("painel").scrollTop = rolagem;
    atualizarTroco();
    var radios = document.querySelectorAll('input[name="forma"]');
    for (var r = 0; r < radios.length; r++) radios[r].onchange = atualizarTroco;
    $("form").onsubmit = function (e) { e.preventDefault(); enviar(); };
    $("btnGps").onclick = pegarLocal;
    if (porBairro()) $("f_bairro").onchange = function () {
      abrirSacola(true);
      if ($("f_bairro").value === OUTRO) avisoErro("Ainda não entregamos nesse bairro. Fale com o boteco pelo WhatsApp.");
    };
    if (!aberto()) avisoErro("O delivery está fechado agora. Seu pedido poderá ser enviado assim que abrir.");
    else if (sub < minimo()) avisoErro("Pedido mínimo de " + moeda(minimo()) + ". Faltam " + moeda(minimo() - sub) + ".");
  }

  // ---------- localização (GPS) ----------
  function textoGps() {
    return local
      ? "<span>✅</span><span>Localização marcada<small>O motoboy vai direto até você (precisão ~" + local.precisao + " m). Toque para atualizar.</small></span>"
      : "<span>📍</span><span>Enviar minha localização<small>Opcional: ajuda o motoboy a achar sua casa pelo GPS</small></span>";
  }
  function pegarLocal() {
    var b = $("btnGps");
    if (!navigator.geolocation) { avisoErro("Este celular não permite pegar a localização."); return; }
    b.innerHTML = "<span>⏳</span><span>Buscando sua localização...<small>Se o celular perguntar, toque em Permitir</small></span>";
    navigator.geolocation.getCurrentPosition(function (pos) {
      local = { lat: Math.round(pos.coords.latitude * 1e6) / 1e6, lng: Math.round(pos.coords.longitude * 1e6) / 1e6,
        precisao: Math.round(pos.coords.accuracy || 0) };
      b.className = "gps ok";
      b.innerHTML = textoGps();
    }, function () {
      b.className = "gps";
      b.innerHTML = textoGps();
      avisoErro("Não conseguimos sua localização. Tudo bem: o endereço já basta.");
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  function campoBairro(atual) {
    var h = '<label class="campo"><span>Bairro</span><select id="f_bairro"><option value="">Escolha seu bairro</option>';
    bairros().forEach(function (b) {
      h += '<option value="' + esc(b.nome) + '"' + (b.nome === atual ? " selected" : "") + ">" + esc(b.nome) + " · " + moeda(b.taxa) + "</option>";
    });
    h += '<option value="' + OUTRO + '"' + (atual === OUTRO ? " selected" : "") + ">Meu bairro não está na lista</option></select></label>";
    return h;
  }

  function campo(id, rotulo, tipo, valor, extra) {
    return '<label class="campo"><span>' + rotulo + '</span><input id="f_' + id + '" type="' + tipo + '" value="' +
      esc(valor || "") + '" ' + (extra || "") + "></label>";
  }
  function forma(valor, icone, texto, atual) {
    return '<label><input type="radio" name="forma" value="' + valor + '"' + ((atual || "dinheiro") === valor ? " checked" : "") +
      '><span><b>' + icone + "</b>" + texto + "</span></label>";
  }
  function formaEscolhida() {
    var r = document.querySelector('input[name="forma"]:checked');
    return r ? r.value : "dinheiro";
  }
  function atualizarTroco() { $("trocoBox").style.display = formaEscolhida() === "dinheiro" ? "block" : "none"; }
  function avisoErro(t) { var e = $("erroForm"); if (e) e.textContent = t || ""; }

  function lerForm() {
    if (!$("form")) return null;
    function v(id) { var el = $("f_" + id); return el ? el.value.trim() : ""; }
    return { nome: v("nome"), telefone: v("telefone"), endereco: v("endereco"), numero: v("numero"), bairro: v("bairro"),
      referencia: v("referencia"), forma: formaEscolhida(), troco: v("troco"), obs: v("obs") };
  }

  // ---------- enviar ----------
  function codigo() {
    var letras = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", s = "";
    for (var i = 0; i < 4; i++) s += letras.charAt(Math.floor(Math.random() * letras.length));
    return s;
  }

  function enviar() {
    var f = lerForm();
    avisoErro("");
    if (!aberto()) return avisoErro("O delivery está fechado agora.");
    var itens = itensSacola(), sub = subtotal();
    if (!itens.length) return avisoErro("Sua sacola está vazia.");
    if (sub < minimo()) return avisoErro("Pedido mínimo de " + moeda(minimo()) + ".");
    if (f.nome.length < 2) return avisoErro("Informe seu nome.");
    if (digitos(f.telefone).length < 10) return avisoErro("Informe seu WhatsApp com DDD.");
    if (porBairro()) {
      if (f.bairro === OUTRO) return avisoErro("Ainda não entregamos nesse bairro. Fale com o boteco pelo WhatsApp.");
      if (!acharBairro(f.bairro)) return avisoErro("Escolha seu bairro na lista.");
    }
    if (f.endereco.length < 3 || !f.numero || f.bairro.length < 2) return avisoErro("Preencha rua, número e bairro.");
    var tx = taxa(f.bairro) || 0;
    var troco = 0;
    if (f.forma === "dinheiro" && f.troco) {
      troco = Math.round(parseFloat(String(f.troco).replace(",", ".")) * 100) / 100;
      if (!(troco > 0)) troco = 0;
      if (troco && troco < sub + tx) return avisoErro("O troco precisa ser para um valor maior que " + moeda(sub + tx) + ".");
    }
    guardar("cliente", f);

    var pedido = {
      uid: uid || "demo",
      status: "novo",
      codigo: codigo(),
      cliente: { nome: f.nome, telefone: digitos(f.telefone), endereco: f.endereco, numero: f.numero,
        bairro: f.bairro, referencia: f.referencia },
      pagamento: { forma: f.forma, trocoPara: troco },
      obs: f.obs,
      itens: itens.map(function (i) { return { id: i.p.id, nome: i.p.nome, preco: i.p.preco, qtd: i.qtd }; }),
      subtotal: Math.round(sub * 100) / 100,
      taxaEntrega: tx,
      total: Math.round((sub + tx) * 100) / 100
    };
    if (local) pedido.local = local;

    var b = $("btnEnviar");
    b.disabled = true;
    b.textContent = "Enviando...";

    salvarPedido(pedido).then(function (id) {
      sacola = {};
      local = null;
      guardar("sacola", sacola);
      guardar("ultimoPedido", id);
      mostrarCardapio();
      mostrarBarra();
      acompanhar(id);
    }).catch(function (e) {
      b.disabled = false;
      b.textContent = "Tentar de novo";
      avisoErro("Não foi possível enviar: " + (e && e.message ? e.message : e) + ". Confira a internet.");
    });
  }

  function salvarPedido(p) {
    if (DEMO) {
      demoPedido = p; demoPedido.id = "demo"; demoPedido.criadoEm = new Date();
      return Promise.resolve("demo");
    }
    p.criadoEm = firebase.firestore.FieldValue.serverTimestamp();
    var ref = db.collection("pedidos").doc();
    return ref.set(p).then(function () { return ref.id; });
  }

  // ---------- acompanhar ----------
  var PASSOS = [
    ["novo", "📨", "Pedido enviado", "Aguardando o boteco confirmar"],
    ["aceito", "👍", "Confirmado", "Seu pedido está sendo preparado"],
    ["saiu", "🛵", "Saiu para entrega", "Já já chega aí"],
    ["entregue", "🍻", "Entregue", "Bom proveito!"]
  ];

  function acompanhar(id) {
    if (pararPedido) { pararPedido(); pararPedido = null; }
    abrirPainel("pedido", '<h3>Seu pedido</h3><div class="vazio">Carregando...</div>');
    var mostrar = function (p) {
      if ($("painel").dataset.tipo !== "pedido") return;
      if (!p) {
        guardar("ultimoPedido", null);
        $("btnAcompanhar").hidden = true;
        $("painelMiolo").innerHTML = '<button class="fechar" id="fecharPainel">✕</button><h3>Seu pedido</h3>' +
          '<div class="vazio">Não encontramos esse pedido.</div>';
        $("fecharPainel").onclick = fecharPainel;
        return;
      }
      $("painelMiolo").innerHTML = '<button class="fechar" id="fecharPainel" aria-label="Fechar">✕</button>' + htmlPedido(p);
      $("fecharPainel").onclick = fecharPainel;
      var novo = $("btnNovo");
      if (novo) novo.onclick = function () { guardar("ultimoPedido", null); $("btnAcompanhar").hidden = true; fecharPainel(); };
      var canc = $("btnCancelar");
      if (canc) canc.onclick = function () { cancelar(id); };
      $("btnAcompanhar").hidden = ["entregue", "recusado", "cancelado"].indexOf(p.status) >= 0;
    };
    if (DEMO) { mostrar(demoPedido); demoAvancar(mostrar); return; }
    pararPedido = db.collection("pedidos").doc(id).onSnapshot(function (d) {
      mostrar(d.exists ? d.data() : null);
    }, function () { mostrar(null); });
  }

  function htmlPedido(p) {
    var html = "<h3>Seu pedido</h3><div>Código <span class=\"codigo\">" + esc(p.codigo || "") + "</span></div>";
    if (p.status === "recusado" || p.status === "cancelado") {
      html += '<div class="resultado"><div class="grande">😕</div><b>' +
        (p.status === "recusado" ? "O boteco não pôde aceitar este pedido" : "Pedido cancelado") + "</b>" +
        (p.motivo ? "<p class=\"sub\">" + esc(p.motivo) + "</p>" : "") + "</div>";
    } else {
      var atual = 0;
      PASSOS.forEach(function (s, i) { if (s[0] === p.status) atual = i; });
      html += '<ul class="passos">';
      PASSOS.forEach(function (s, i) {
        html += '<li class="' + (i <= atual ? "feito" : "") + (i === atual ? " agora" : "") + '"><span class="bola">' + s[1] +
          "</span><span><b>" + s[2] + "</b>" + (i === atual ? "<small>" + s[3] + "</small>" : "") + "</span></li>";
      });
      html += "</ul>";
    }
    (p.itens || []).forEach(function (i) {
      html += '<div class="linha"><span><span class="q">' + i.qtd + "x</span>" + esc(i.nome) + "</span><span>" + moeda(i.preco * i.qtd) + "</span></div>";
    });
    html += '<div class="linha sub"><span>Taxa de entrega</span><span>' + moeda(num(p.taxaEntrega, 0)) + "</span></div>" +
      '<div class="linha total"><span>Total</span><span>' + moeda(num(p.total, 0)) + "</span></div>" +
      '<p class="sub">Pagamento: ' + (FORMAS[p.pagamento && p.pagamento.forma] || "") +
      (p.pagamento && p.pagamento.trocoPara ? " (troco para " + moeda(p.pagamento.trocoPara) + ")" : "") + "</p>";
    var zap = config ? digitos(config.whatsapp).replace(/^55/, "") : "";
    if (zap.length >= 10 && ["entregue", "cancelado"].indexOf(p.status) < 0)
      html += '<a class="secundario" style="display:block;text-align:center;text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/55' +
        zap + "?text=" + encodeURIComponent("Olá! Sobre o meu pedido #" + (p.codigo || "")) + '">💬 Falar com o boteco</a>';
    if (p.status === "novo") html += '<button class="secundario" id="btnCancelar">Cancelar pedido</button>';
    if (["entregue", "recusado", "cancelado"].indexOf(p.status) >= 0)
      html += '<button class="principal" id="btnNovo">Fazer outro pedido</button>';
    return html;
  }

  function cancelar(id) {
    if (!confirm("Cancelar este pedido?")) return;
    if (DEMO) { demoPedido.status = "cancelado"; acompanhar("demo"); return; }
    db.collection("pedidos").doc(id).update({ status: "cancelado", canceladoEm: firebase.firestore.FieldValue.serverTimestamp() })
      .catch(function () { alert("O boteco já confirmou o pedido. Para cancelar, fale com eles pelo WhatsApp."); });
  }

  $("btnSacola").onclick = function () { abrirSacola(false); };
  $("btnAcompanhar").onclick = function () { var id = ler("ultimoPedido"); if (id) acompanhar(id); };

  // ---------- dados ----------
  function iniciar() {
    sacola = ler("sacola") || {};
    var ultimo = ler("ultimoPedido");
    if (ultimo && !DEMO) $("btnAcompanhar").hidden = false;

    if (DEMO) { carregarDemo(); return; }
    if (SEM_CONFIG) {
      $("status").querySelector("span").textContent = "Em configuração";
      $("lista").innerHTML = '<div class="vazio">A página ainda não foi configurada (config.js).</div>';
      return;
    }

    firebase.initializeApp(cfg);
    db = firebase.firestore();
    auth = firebase.auth();
    // Só para testes no computador: http://localhost:.../?emulador
    if (location.hostname === "localhost" && /[?&]emulador/.test(location.search)) {
      db.useEmulator("localhost", 8089);
      auth.useEmulator("http://localhost:9099", { disableWarnings: true });
    }
    auth.onAuthStateChanged(function (u) {
      if (u) { uid = u.uid; return; }
      auth.signInAnonymously().catch(function (e) {
        $("avisoTopo").innerHTML = '<div class="aviso">Erro ao conectar: ' + esc(e.message) + "</div>";
      });
    });

    db.collection("delivery").doc("config").onSnapshot(function (d) {
      config = d.exists ? d.data() : { aberto: false };
      mostrarStatus();
    }, function (e) {
      $("avisoTopo").innerHTML = '<div class="aviso">Não foi possível carregar: ' + esc(e.message) + "</div>";
    });

    db.collection("cardapio_delivery").onSnapshot(function (q) {
      produtos = [];
      q.forEach(function (d) {
        var x = d.data();
        if (typeof x.preco !== "number") return;
        produtos.push({ id: d.id, nome: x.nome || "", preco: x.preco, categoria: x.categoria || "Outros",
          foto: x.foto || "", esgotado: !!x.esgotado });
      });
      produtos.sort(function (a, b) { return ordemCat(a.categoria) - ordemCat(b.categoria) || a.nome.localeCompare(b.nome, "pt-BR"); });
      mostrarCardapio();
      mostrarBarra();
    }, function (e) {
      $("lista").innerHTML = '<div class="vazio">Não foi possível carregar o cardápio.<br>' + esc(e.message) + "</div>";
    });
  }

  // ---------- modo demonstração ----------
  var demoPedido = null;
  function carregarDemo() {
    config = { aberto: true, pedidoMinimo: 20, taxaEntrega: 6, whatsapp: "99900000000", mensagem: "",
      bairros: [{ nome: "Centro", taxa: 6 }, { nome: "Cohab I", taxa: 8 }, { nome: "Trizidela", taxa: 9 }, { nome: "Areal", taxa: 7 }] };
    produtos = [
      { id: "1", nome: "Skol Lata 350ml", preco: 6.5, categoria: "Cervejas" },
      { id: "2", nome: "Brahma Litrão", preco: 12, categoria: "Cervejas" },
      { id: "3", nome: "Heineken Long Neck", preco: 9, categoria: "Cervejas", esgotado: true },
      { id: "4", nome: "Coca-Cola 2L", preco: 13, categoria: "Refrigerantes e sucos" },
      { id: "5", nome: "Porção de fritas", preco: 25, categoria: "Porções" },
      { id: "6", nome: "Calabresa acebolada", preco: 30, categoria: "Porções" },
      { id: "7", nome: "X-Burguer", preco: 18, categoria: "Lanches" }
    ];
    mostrarStatus();
    mostrarCardapio();
    mostrarBarra();
  }
  function demoAvancar(mostrar) {
    var ordem = ["novo", "aceito", "saiu", "entregue"];
    var t = setInterval(function () {
      if (!demoPedido || ["entregue", "cancelado"].indexOf(demoPedido.status) >= 0) { clearInterval(t); return; }
      demoPedido.status = ordem[ordem.indexOf(demoPedido.status) + 1];
      mostrar(demoPedido);
    }, 4000);
  }

  iniciar();
})();

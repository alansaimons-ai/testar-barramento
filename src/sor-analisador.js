/* Analisador de curvas OTDR (.SOR, Telcordia SR-4731 v1.x/2.x) — leitor, análise automática e visualizador.
   Roda 100% no navegador. Expõe window.TBSOR = { parse, analyze, open }. */
(function () {
  "use strict";
  var SOL = 0.299792458; // km/µs

  /* ---------------- LIMITES DA ANÁLISE AUTOMÁTICA (ajuste aqui) ---------------- */
  var LIM = {
    emenda: { warn: 0.30, bad: 0.60 },        // dB — evento não refletivo (fusão)
    conector: { warn: 0.50, bad: 1.00 },      // dB — evento refletivo
    reflet: { warn: -35, bad: -26 },          // dB — refletância (mais perto de 0 = pior)
    ganho: -0.20,                             // dB — "ganho" aparente abaixo disso vira aviso
    atenuacao: function (wl) {                // dB/km por trecho de fibra
      return wl && wl < 1400 ? { warn: 0.40, bad: 0.50 } : { warn: 0.28, bad: 0.35 };
    },
    distPct: { warn: 2, bad: 5 }              // % de diferença p/ distância informada do trecho
  };

  /* ---------------- LEITOR ---------------- */
  function parse(buf) {
    var u8 = new Uint8Array(buf), dv = new DataView(buf), p = 0;
    var out = { ok: false, erro: "", gen: {}, sup: {}, fxd: {}, events: [], summary: {}, blocks: {}, trace: null };
    function str() {
      var a = [];
      while (p < u8.length && u8[p] !== 0) a.push(u8[p++]);
      p++;
      try { return new TextDecoder("utf-8").decode(new Uint8Array(a)); } catch (e) { return String.fromCharCode.apply(null, a); }
    }
    function fx(n) { var s = ""; for (var i = 0; i < n; i++) s += String.fromCharCode(u8[p++]); return s; }
    function U16() { var v = dv.getUint16(p, true); p += 2; return v; }
    function I16() { var v = dv.getInt16(p, true); p += 2; return v; }
    function U32() { var v = dv.getUint32(p, true); p += 4; return v; }
    function I32() { var v = dv.getInt32(p, true); p += 4; return v; }
    try {
      if (u8.length < 40) throw new Error("Arquivo muito pequeno para ser um .SOR.");
      var head = str();
      var v2 = head === "Map";
      if (!v2) p = 0;
      out.version = (U16() * 0.01).toFixed(2); out.v2 = v2;
      var mapSize = U32(), nb = U16() - 1, pos = mapSize, b = {};
      for (var i = 0; i < nb; i++) {
        var nm = str(), ver = U16(), sz = U32();
        b[nm] = { pos: pos, size: sz, ver: (ver * 0.01).toFixed(2) };
        pos += sz;
      }
      out.blocks = b;
      function go(name) {
        var r = b[name];
        if (!r) return false;
        p = r.pos;
        if (v2) { var h = str(); if (h !== name) throw new Error("Bloco " + name + " inválido."); }
        return true;
      }
      /* GenParams */
      if (go("GenParams")) {
        var g = out.gen;
        g.idioma = fx(2); g.cabo = str(); g.fibra = str();
        if (v2) g.tipoFibra = U16();
        g.comprimentoOnda = U16();
        g.locA = str(); g.locB = str(); g.codigoCabo = str();
        g.condicao = fx(2); g.offsetUsuario = I32(); if (v2) g.offsetUsuarioDist = I32();
        g.operador = str(); g.comentarios = str();
      }
      /* SupParams */
      if (go("SupParams")) {
        var s = out.sup;
        s.fornecedor = str(); s.otdr = str(); s.otdrSerie = str(); s.modulo = str(); s.moduloSerie = str(); s.software = str(); s.outro = str();
      }
      /* FxdParams */
      if (!go("FxdParams")) throw new Error("Bloco FxdParams ausente.");
      var f = out.fxd;
      f.data = U32(); f.unidade = fx(2); f.comprimentoOnda = U16() * 0.1; f.acqOffset = I32(); if (v2) f.acqOffsetDist = I32();
      var npw = U16(), pw = [], ss = [], np = [], k;
      for (k = 0; k < npw; k++) pw.push(U16());
      for (k = 0; k < npw; k++) ss.push(U32());
      for (k = 0; k < npw; k++) np.push(U32());
      f.pulsos = pw; f.pulso = pw[0]; f.espacamento = ss[0]; f.pontos = np[0];
      f.ior = U32() * 1e-5; f.backscatter = U16() * -0.1; f.medias = U32(); if (v2) f.tempoMedia = U16() * 0.1;
      f.alcance = U32() * 2e-5; if (v2) f.acqRangeDist = I32(); f.frontPanel = I32();
      f.ruidoNivel = U16(); f.ruidoEscala = I16(); f.potenciaOffset = U16();
      f.limPerda = U16() * 0.001; f.limRefl = U16() * -0.001; f.limFim = U16() * 0.001;
      f.tipoTraco = v2 ? fx(2) : "";
      if (!(f.ior > 1 && f.ior < 2)) throw new Error("Índice de refração inválido (" + f.ior + ").");
      var wlc = [f.comprimentoOnda, out.gen.comprimentoOnda, f.comprimentoOnda * 10].filter(function (w) { return w >= 800 && w <= 1700; });
      f.comprimentoOnda = wlc.length ? wlc[0] : f.comprimentoOnda;
      var fk = 1e-4 * SOL / f.ior;              // km por unidade de tempo-de-viagem (100 ps)
      var dxKm = f.espacamento * 1e-8 * SOL / f.ior; // km por amostra
      f.dxM = dxKm * 1000;
      /* KeyEvents */
      if (go("KeyEvents")) {
        var nev = U16();
        for (k = 0; k < nev; k++) {
          var e = {};
          e.n = U16(); e.dist = U32() * fk; e.inclinacao = I16() * 0.001; e.perda = I16() * 0.001; e.refl = I32() * 0.001;
          e.tipo = fx(8);
          if (v2) { e.fimAnterior = U32() * fk; e.inicio = U32() * fk; e.fim = U32() * fk; e.inicioProx = U32() * fk; e.pico = U32() * fk; }
          else { e.fimAnterior = e.inicio = e.fim = e.inicioProx = e.pico = e.dist; }
          e.comentario = str();
          var m = /^(.)(.)/.exec(e.tipo) || [];
          e.natureza = m[1] === "1" ? "refl" : m[1] === "2" ? "multi" : "nrefl";
          e.manual = m[2] === "A";
          out.events.push(e);
        }
        var sm = out.summary;
        sm.perdaTotal = I32() * 0.001; sm.perdaIni = I32() * fk; sm.perdaFim = U32() * fk;
        sm.orl = U16() * 0.001; sm.orlIni = I32() * fk; sm.orlFim = U32() * fk;
        if (out.events.length) out.events[out.events.length - 1].fim_de_fibra = true;
      }
      /* DataPts */
      if (!go("DataPts")) throw new Error("Bloco DataPts ausente.");
      var N = U32(), ntr = I16(), N2 = U32(), sc = U16() / 1000;
      if (N < 2 || N > 5e6) throw new Error("Número de pontos inválido (" + N + ").");
      var raw = new Uint16Array(N);
      for (k = 0; k < N; k++) raw[k] = dv.getUint16(p + 2 * k, true);
      var fs = 0.001 * sc, ymax = 0, ymin = 65535;
      for (k = 0; k < N; k++) { if (raw[k] > ymax) ymax = raw[k]; if (raw[k] < ymin) ymin = raw[k]; }
      /* nível (dB) relativo ao início da fibra: raw maior = menos potência */
      var ref = median(raw, Math.min(N - 1, Math.max(1, Math.round(N * 0.01))), Math.min(N, Math.max(3, Math.round(N * 0.03))));
      var y = new Float32Array(N);
      for (k = 0; k < N; k++) y[k] = (ref - raw[k]) * fs;
      /* orientação: o início deve ser mais forte que o meio */
      var a1 = avg(y, 0.01, 0.10), a2 = avg(y, 0.40, 0.50);
      if (a2 > a1) for (k = 0; k < N; k++) y[k] = -y[k];
      out.trace = { n: N, dx: dxKm, y: y, tracos: ntr };
      out.ok = true;
    } catch (err) {
      out.erro = err && err.message ? err.message : String(err);
    }
    return out;
  }
  function median(a, i0, i1) { var t = Array.prototype.slice.call(a, i0, i1).sort(function (x, y) { return x - y; }); return t[t.length >> 1]; }
  function avg(y, f0, f1) { var n = y.length, i0 = Math.floor(n * f0), i1 = Math.max(i0 + 1, Math.floor(n * f1)), s = 0; for (var i = i0; i < i1; i++) s += y[i]; return s / (i1 - i0); }

  /* ---------------- ANÁLISE AUTOMÁTICA ---------------- */
  var SEV = { ok: 0, info: 1, warn: 2, bad: 3 };
  function lsSlope(tr, x0, x1) { // dB/km por mínimos quadrados entre x0 e x1 (km)
    var i0 = Math.max(0, Math.ceil(x0 / tr.dx)), i1 = Math.min(tr.n - 1, Math.floor(x1 / tr.dx));
    if (i1 - i0 < 5) return null;
    var sx = 0, sy = 0, sxx = 0, sxy = 0, c = i1 - i0 + 1;
    for (var i = i0; i <= i1; i++) { var x = i * tr.dx; sx += x; sy += tr.y[i]; sxx += x * x; sxy += x * tr.y[i]; }
    var d = c * sxx - sx * sx;
    return d ? (c * sxy - sx * sy) / d : null;
  }
  function analyze(P, opt) {
    opt = opt || {};
    var R = { sev: "ok", findings: [], evSev: {}, secoes: [], metricas: {} };
    if (!P.ok) return R;
    var ev = P.events, tr = P.trace, wl = P.fxd.comprimentoOnda || P.gen.comprimentoOnda, ln = ev.length ? ev[ev.length - 1].dist : tr.n * tr.dx;
    var att = LIM.atenuacao(wl);
    function add(sev, titulo, det, idx) {
      R.findings.push({ sev: sev, titulo: titulo, det: det, ev: idx == null ? null : idx });
      if (SEV[sev] > SEV[R.sev] && sev !== "info") R.sev = sev;
      if (idx != null && (!R.evSev[idx] || SEV[sev] > SEV[R.evSev[idx]])) R.evSev[idx] = sev;
    }
    function f2(v) { return (v > 0 ? "+" : "") + v.toFixed(2); }
    /* eventos */
    ev.forEach(function (e, i) {
      var fim = !!e.fim_de_fibra, nm = "Evento " + e.n + " (" + e.dist.toFixed(3) + " km)";
      if (!fim) {
        var l = e.perda, lim = e.natureza === "nrefl" ? LIM.emenda : LIM.conector, nome = e.natureza === "nrefl" ? "emenda/dobra" : "conector/reflexão";
        if (l >= lim.bad) add("bad", "Perda alta em " + nome, nm + ": " + l.toFixed(2) + " dB (limite crítico " + lim.bad.toFixed(2) + " dB).", i);
        else if (l >= lim.warn) add("warn", "Perda acima do esperado em " + nome, nm + ": " + l.toFixed(2) + " dB (atenção a partir de " + lim.warn.toFixed(2) + " dB).", i);
        else if (l <= LIM.ganho) add("info", "Ganho aparente", nm + ": " + l.toFixed(2) + " dB. Efeito de diferença de retroespalhamento; use a média bidirecional (LR+RL).", i);
      }
      if (e.natureza !== "nrefl" && e.refl !== 0) {
        if (e.refl >= LIM.reflet.bad && !fim) add("bad", "Reflectância muito alta", nm + ": " + e.refl.toFixed(1) + " dB (pior que " + LIM.reflet.bad + " dB) — conector sujo/danificado ou mal acoplado.", i);
        else if (e.refl >= LIM.reflet.warn && !fim) add("warn", "Reflectância elevada", nm + ": " + e.refl.toFixed(1) + " dB (pior que " + LIM.reflet.warn + " dB).", i);
      }
    });
    /* seções de fibra entre eventos */
    var plen = (P.fxd.pulso || 100) * 1e-3 * SOL / P.fxd.ior / 2; // comprimento do pulso em km
    var margem = Math.max(0.01, tr.dx * 3, plen), minSec = Math.max(0.3, plen * 4);
    for (var i = 0; i < ev.length - 1; i++) {
      var x0 = (ev[i].fim > ev[i].dist ? ev[i].fim : ev[i].dist) + margem * (ev[i].natureza === "nrefl" ? 1 : 2), x1 = (ev[i + 1].inicio && ev[i + 1].inicio < ev[i + 1].dist ? ev[i + 1].inicio : ev[i + 1].dist) - margem;
      if (x1 - x0 < minSec) continue;
      var sl = lsSlope(tr, x0, x1);
      if (sl == null) continue;
      var a = -sl, s = { de: ev[i].n, ate: ev[i + 1].n, x0: x0, x1: x1, att: a, sev: "ok" };
      if (a >= att.bad) s.sev = "bad"; else if (a >= att.warn) s.sev = "warn";
      R.secoes.push(s);
      if (s.sev !== "ok") add(s.sev, "Atenuação alta na fibra", "Entre eventos " + ev[i].n + " e " + ev[i + 1].n + " (" + x0.toFixed(2) + "–" + x1.toFixed(2) + " km): " + a.toFixed(3) + " dB/km (limite " + (s.sev === "bad" ? att.bad : att.warn) + " dB/km).", s.sev === "bad" || s.sev === "warn" ? i + 1 : null);
    }
    /* globais */
    var first = ev.length ? Math.min(ev[0].fim > 0.05 ? ev[0].fim : 0.05, ln * 0.1) : 0.05;
    var gs = lsSlope(tr, first + margem, Math.max(first + 0.3, ln - 0.1));
    var perdaTot = P.summary.perdaTotal;
    var m = R.metricas;
    m.comprimento = ln; m.perdaTotal = perdaTot; m.attMedia = gs != null ? -gs : null; m.orl = P.summary.orl; m.nEventos = ev.length;
    m.pior = ev.filter(function (e) { return !e.fim_de_fibra; }).reduce(function (a, e) { return !a || e.perda > a.perda ? e : a; }, null);
    m.piorRefl = ev.filter(function (e) { return !e.fim_de_fibra && e.natureza !== "nrefl" && e.refl; }).reduce(function (a, e) { return !a || e.refl > a.refl ? e : a; }, null);
    /* faixa dinâmica: nível inicial - ruído após o fim da fibra */
    var iEnd = Math.min(tr.n - 1, Math.round((ln + 0.2) / tr.dx));
    if (tr.n - iEnd > 30) {
      var t = Array.prototype.slice.call(tr.y, iEnd + 10, tr.n).sort(function (x, y) { return x - y; });
      m.ruido = t[t.length >> 1]; m.dinamica = avg(tr.y, 0.005, 0.02) - m.ruido;
    }
    if (m.attMedia != null) {
      if (m.attMedia >= att.bad) add("bad", "Atenuação média alta", "Média do enlace: " + m.attMedia.toFixed(3) + " dB/km (crítico a partir de " + att.bad + ").", null);
      else if (m.attMedia >= att.warn) add("warn", "Atenuação média elevada", "Média do enlace: " + m.attMedia.toFixed(3) + " dB/km (atenção a partir de " + att.warn + ").", null);
    }
    if (opt.refKm) {
      var d = (ln - opt.refKm) / opt.refKm * 100, ad = Math.abs(d);
      m.dif_dist = d;
      if (ad >= LIM.distPct.bad) add("bad", "Distância diferente do trecho cadastrado", "OTDR: " + ln.toFixed(3) + " km · cadastro: " + opt.refKm + " km (" + f2(d) + "%). Pode ser outro trecho, rompimento ou fibra errada.", null);
      else if (ad >= LIM.distPct.warn) add("warn", "Distância ligeiramente diferente do cadastro", "OTDR: " + ln.toFixed(3) + " km · cadastro: " + opt.refKm + " km (" + f2(d) + "%).", null);
    }
    if (!ev.length) add("warn", "Sem tabela de eventos", "O arquivo não traz eventos — a análise usa só a curva.", null);
    if (ev.length && !ev.some(function (e) { return e.fim_de_fibra; })) add("warn", "Fim de fibra não identificado", "Nenhum evento marcado como fim de fibra.", null);
    if (m.dinamica != null && m.dinamica < 6) add("warn", "Pouca margem sobre o ruído", "Faixa dinâmica útil ~" + m.dinamica.toFixed(1) + " dB; aumente pulso/tempo de médias para ver o fim com clareza.", null);
    R.findings.sort(function (a, b) { return SEV[b.sev] - SEV[a.sev] || ((a.ev == null ? 1e9 : a.ev) - (b.ev == null ? 1e9 : b.ev)); });
    return R;
  }
  /* média bidirecional: A (ida) e B (volta) do mesmo enlace */
  function bidir(A, B) {
    var r = {}, LA = A.events.length ? A.events[A.events.length - 1].dist : 0, LB = B.events.length ? B.events[B.events.length - 1].dist : 0;
    if (!LA || !LB || Math.abs(LA - LB) > Math.max(0.2, 0.03 * LA)) return null;
    var tol = Math.max(0.05, 0.005 * LA);
    A.events.forEach(function (e, i) {
      if (e.fim_de_fibra) return;
      var best = null, bd = 1e9;
      B.events.forEach(function (f) {
        if (f.fim_de_fibra) return;
        var dd = Math.abs((LB - f.dist) - (e.dist - 0)) ; // posição espelhada
        if (dd < bd) { bd = dd; best = f; }
      });
      if (best && bd <= tol) r[i] = { media: (e.perda + best.perda) / 2, volta: best.perda };
    });
    return r;
  }
  /* comparação evento a evento entre duas curvas (atual x anterior) */
  function compare(A, B, opt) {
    var out = [], ea = A.events, eb = B.events, nt = !!(opt && opt.neutral);
    var LA = ea.length ? ea[ea.length - 1].dist : 0, LB = eb.length ? eb[eb.length - 1].dist : 0;
    var tol = Math.max(0.05, 0.005 * Math.max(LA, LB));
    function f2(v) { return (v > 0 ? "+" : "") + v.toFixed(2); }
    if (LA && LB) {
      var dd = LA - LB;
      out.push({ sev: Math.abs(dd) > Math.max(0.05, 0.005 * LB) ? "warn" : "ok", titulo: "Comprimento", det: (nt ? "Atual " : "Agora ") + LA.toFixed(3) + " km · " + (nt ? "comparada " : "anterior ") + LB.toFixed(3) + " km (" + f2(dd * 1000) + " m)." });
    }
    var ta = A.summary.perdaTotal, tb = B.summary.perdaTotal;
    if (ta != null && tb != null) {
      var d = ta - tb;
      out.push({ sev: d >= 1 ? "bad" : d >= 0.5 ? "warn" : d <= -0.5 ? "info" : "ok", titulo: "Perda total", det: (nt ? "Atual " : "Agora ") + ta.toFixed(2) + " dB · " + (nt ? "comparada " : "anterior ") + tb.toFixed(2) + " dB (" + f2(d) + " dB, " + (Math.abs(d) < 0.1 ? (nt ? "iguais" : "estável") : d > 0 ? (nt ? "atual maior" : "piorou") : (nt ? "atual menor" : "melhorou")) + ")." });
    }
    var used = {};
    ea.forEach(function (e) {
      if (e.fim_de_fibra) return;
      var best = null, bd = 1e9, bi = -1;
      eb.forEach(function (f, j) { if (f.fim_de_fibra) return; var dd2 = Math.abs(f.dist - e.dist); if (dd2 < bd) { bd = dd2; best = f; bi = j; } });
      if (best && bd <= tol) {
        used[bi] = 1;
        var dl = e.perda - best.perda;
        if (Math.abs(dl) >= 0.15) out.push({ sev: dl >= 0.5 ? "bad" : dl >= 0.15 ? "warn" : "info", titulo: "Evento " + e.n + " (" + e.dist.toFixed(3) + " km)", det: "Perda " + e.perda.toFixed(2) + " dB " + (nt ? "na atual vs " : "agora vs ") + best.perda.toFixed(2) + " dB " + (nt ? "na comparada" : "antes") + " (" + f2(dl) + " dB, " + (nt ? (dl > 0 ? "atual maior" : "atual menor") : dl > 0 ? "piorou" : "melhorou") + ").", ev: ea.indexOf(e) });
      } else out.push({ sev: "warn", titulo: (nt ? "Só na curva atual: evento " : "Evento novo ") + e.n + " (" + e.dist.toFixed(3) + " km)", det: (nt ? "Não aparece na curva comparada (" : "Não existia na curva anterior (") + e.perda.toFixed(2) + " dB).", ev: ea.indexOf(e) });
    });
    eb.forEach(function (f, j) { if (!f.fim_de_fibra && !used[j]) out.push({ sev: "info", titulo: (nt ? "Só na curva comparada (" : "Evento sumiu (") + f.dist.toFixed(3) + " km)", det: (nt ? "Evento com " : "Existia antes (") + f.perda.toFixed(2) + (nt ? " dB que não aparece na atual." : " dB) e não aparece agora.") }); });
    out.sort(function (a, b) { return SEV[b.sev] - SEV[a.sev]; });
    return out;
  }

  function paramList(nm, P) {
    var f = P.fxd, g = P.gen, su = P.sup;
    return [
        ["Arquivo", nm], ["Versão SOR", P.version], ["Data do ensaio", fmtData(f.data)], ["Comprimento de onda", (f.comprimentoOnda || "") + " nm"], ["Largura de pulso", f.pulso + " ns"],
        ["Alcance", f.alcance.toFixed(2) + " km"], ["Resolução", f.dxM.toFixed(2) + " m"], ["Pontos", P.trace.n], ["Índice de refração", f.ior.toFixed(5)], ["Médias", f.medias + (f.tempoMedia ? " (" + f.tempoMedia.toFixed(0) + " s)" : "")],
        ["Tipo de traço", f.tipoTraco], ["Limiar de perda", f.limPerda.toFixed(3) + " dB"], ["Limiar de reflexão", f.limRefl.toFixed(1) + " dB"], ["Limiar fim de fibra", f.limFim.toFixed(1) + " dB"],
        ["Cabo", g.cabo], ["Fibra", g.fibra], ["Local A", g.locA], ["Local B", g.locB], ["Operador", g.operador], ["Comentários", g.comentarios],
        ["Equipamento", [su.fornecedor, su.otdr].filter(Boolean).join(" ")], ["Série", su.otdrSerie], ["Módulo", su.modulo], ["Software", su.software]
      ].filter(function (r) { return r[1] != null && String(r[1]).trim() !== ""; });
  }
  /* ---------------- VISUALIZADOR ---------------- */
  var CSS_ID = "tbsor-css";
  var CSS = ".sv{position:fixed;inset:0;z-index:300;background:var(--bg);color:var(--tx);overflow:auto;font-family:'Inter',-apple-system,system-ui,sans-serif}" +
    ".sv *{box-sizing:border-box}.sv-in{max-width:1180px;margin:0 auto;padding:14px 14px 40px}" +
    ".sv-h{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}" +
    ".sv-t{font-size:16px;font-weight:800}.sv-btn{background:var(--sf2);color:var(--tx);border:1px solid var(--bd);border-radius:6px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer}" +
    ".sv-btn:hover{background:var(--hv)}.sv-btn.on{background:#0ea5e9;color:#fff;border-color:#0ea5e9}" +
    ".sv-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}" +
    ".sv-card{background:var(--sf);border:1px solid var(--bd);border-radius:10px;padding:12px;margin-bottom:12px}" +
    ".sv-lb{font-size:10px;text-transform:uppercase;letter-spacing:.1em;color:#0ea5e9;font-weight:700;margin-bottom:8px}" +
    ".sv-ver{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.sv-vb{font-size:20px;font-weight:800;padding:6px 16px;border-radius:8px;border:2px solid}" +
    ".sv-k{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}.sv-k>div{background:var(--sf2);border-radius:8px;padding:8px 10px}" +
    ".sv-k b{display:block;font-size:16px;font-variant-numeric:tabular-nums}.sv-k span{font-size:10px;color:var(--mt);font-weight:600}" +
    ".sv-f{border-left:4px solid;background:var(--sf2);border-radius:6px;padding:7px 10px;margin-bottom:6px;font-size:12px}.sv-f b{display:block;font-size:12px}.sv-f i{font-style:normal;color:var(--mt)}" +
    ".sv-cv{position:relative;width:100%;height:380px;background:var(--sf2);border:1px solid var(--bd);border-radius:8px;overflow:hidden;touch-action:none}" +
    ".sv-cv canvas{width:100%;height:100%;display:block;cursor:crosshair}" +
    ".sv-ro{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;margin-top:8px;font-variant-numeric:tabular-nums}.sv-ro span{background:var(--sf2);padding:3px 9px;border-radius:6px}" +
    ".sv-tb{width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}.sv-tb th{font-size:10px;text-transform:uppercase;color:var(--mt);text-align:left;padding:5px 6px;border-bottom:1px solid var(--bd);white-space:nowrap}" +
    ".sv-tb td{padding:6px;border-bottom:1px solid var(--bd);white-space:nowrap}.sv-tb tr.ev{cursor:pointer}.sv-tb tr.ev:hover{background:var(--hv)}.sv-tbw{overflow-x:auto}" +
    ".sv-chip{display:inline-block;padding:1px 8px;border-radius:5px;font-size:10px;font-weight:700;border:1px solid}" +
    ".sv-pg{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:4px 18px;font-size:12px}.sv-pg div{display:flex;justify-content:space-between;gap:8px;border-bottom:1px dashed var(--bd);padding:3px 0}.sv-pg span{color:var(--mt)}" +
    ".sv select{background:var(--sf2);color:var(--tx);border:1px solid var(--bd);border-radius:6px;padding:6px 8px;font-size:12px;max-width:100%}" +
    ".sv-note{font-size:11px;color:var(--mt);margin-top:6px}" +
    ".sv-ms{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.sv-ms label{display:inline-flex;align-items:center;gap:7px;padding:6px 10px;border:1px solid var(--bd);border-radius:8px;background:var(--sf2);font-size:12px;font-weight:600;cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}" +
    ".sv-ms label.on{border-color:var(--c);box-shadow:inset 0 0 0 1px var(--c);background:var(--sf)}.sv-ms label.cur{opacity:.75;cursor:default}.sv-ms input{width:16px;height:16px;margin:0;accent-color:var(--c)}" +
    ".sv-ms i{width:14px;height:4px;border-radius:2px;background:var(--c);display:inline-block}" +
    ".sv-mq{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.sv-mq .sv-btn{padding:4px 10px;font-size:11px}" +
    ".sv-gd>summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:700;-webkit-tap-highlight-color:transparent}.sv-gd>summary::-webkit-details-marker{display:none}" +
    ".sv-gd>summary .sv-gda{font-size:11px;font-weight:600;color:var(--mt)}.sv-gd[open]>summary{margin-bottom:10px}.sv-gd[open]>summary .sv-gda b:first-child,.sv-gd:not([open])>summary .sv-gda b:last-child{display:none}" +
    ".sv-gd a.sv-gdi{display:block;border:1px solid var(--bd);border-radius:8px;overflow:hidden;background:#f3f6fb}.sv-gd img{display:block;width:100%;height:auto}";
  var COR = { ok: "#16a34a", info: "#0ea5e9", warn: "#ca8a04", bad: "#dc2626" };
  var ROT = { ok: "SEM ANOMALIAS", warn: "ATENÇÃO", bad: "ANOMALIAS CRÍTICAS" };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function dl(name, text, mime) {
    var a = document.createElement("a"), u = URL.createObjectURL(new Blob([text], { type: mime || "text/csv;charset=utf-8" }));
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 3000);
  }
  function tipoTxt(e) { return (e.natureza === "refl" ? "Reflexão" : e.natureza === "multi" ? "Reflexão saturada" : "Perda/emenda") + (e.fim_de_fibra ? " · FIM" : "") + (e.manual ? " · manual" : ""); }
  function fmtData(t) { var d = new Date(t * 1000); return isNaN(d) ? "" : d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }); }
  function ticks(a, b, n) {
    var span = b - a, st = Math.pow(10, Math.floor(Math.log10(span / n))), m = span / n / st, step = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * st, r = [];
    for (var v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) r.push(+v.toFixed(10));
    return { v: r, step: step };
  }

  /* Manual: guia de ajuste do OTDR (imagem estática na raiz do site) */
  var GUIA_SRC = "guia-otdr-barramento-dwdm.png";
  function guiaCard(aberto) {
    return '<details class="sv-card sv-gd" id="sv-guia"' + (aberto ? " open" : "") + '><summary><span>📘 Manual · Guia de ajuste do OTDR (fibra para barramento DWDM)</span><span class="sv-gda"><b>▸ Mostrar</b><b>▾ Ocultar</b></span></summary>' +
      '<div class="sv-note" style="margin:0 0 8px">Pulso, alcance e média recomendados por extensão do enlace. Toque na imagem para abrir em tamanho real.</div>' +
      '<a class="sv-gdi" href="' + GUIA_SRC + '" target="_blank" rel="noopener"><img src="' + GUIA_SRC + '" alt="Guia de ajuste inicial do OTDR para fibra de barramento DWDM: pulso, alcance e média por extensão do enlace" loading="lazy"></a></details>';
  }

  function open(cfg) {
    if (!document.getElementById(CSS_ID)) { var s = document.createElement("style"); s.id = CSS_ID; s.textContent = CSS; document.head.appendChild(s); }
    function mkItem(name, buf) { var P = parse(buf); return { name: name, P: P, A: P.ok ? analyze(P, { refKm: cfg.refKm }) : null }; }
    var items = (cfg.items || []).map(function (it) { return mkItem(it.name, it.buf); });
    var root = document.createElement("div"); root.className = "sv"; document.body.appendChild(root);
    var prevOverflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    var S = { i: 0, ms: {}, view: null, ca: null, cb: null, next: "a", cmp: null, cmpP: null, cmpName: "", cmpRes: null, hover: null, selEv: null, showCmp: true, drag: null, cmpMsg: "", guia: null };

    function close() { document.body.style.overflow = prevOverflow; window.removeEventListener("keydown", onKey); root.remove(); }
    function onKey(e) { if (e.key === "Escape") close(); }
    window.addEventListener("keydown", onKey);

    function cur() { return items[S.i]; }
    /* seleção múltipla para comparação: índices marcados (além da curva aberta) */
    var PAL = ["#3B82F6", "#F59E0B", "#EF4444", "#8B5CF6", "#06B6D4", "#EC4899", "#84CC16", "#F97316", "#14B8A6", "#6366F1", "#A16207", "#DB2777", "#0EA5E9", "#65A30D", "#9333EA", "#B45309"];
    function msList() { return Object.keys(S.ms).map(Number).filter(function (k) { return S.ms[k] && k !== S.i && items[k] && items[k].P.ok; }).sort(function (a, b) { return a - b; }); }
    function msCol(k) { var L = msList(), j = L.indexOf(k); return j < 0 ? "#22A861" : PAL[j % PAL.length]; }
    function wlOf(it) { return it && it.P && it.P.ok ? Math.round(it.P.fxd.comprimentoOnda || 0) : 0; }
    function applySel() {
      var L = msList(); S.cmpSel = null; S.cmpRes = null; S.cmpMsg = "";
      if (L.length === 1) { var o = items[L[0]]; S.cmpP = o.P; S.cmpA = o.A || analyze(o.P, {}); S.cmpName = o.name; S.cmpRes = compare(cur().P, o.P, { neutral: true }); S.cmpSel = "i:" + L[0]; S.showCmp = true; }
      else S.cmpP = null;
    }
    function fit(full) {
      var it = cur(); if (!it || !it.P.ok) return;
      var tr = it.P.trace, L = tr.n * tr.dx, ev = it.P.events, ln = ev.length ? ev[ev.length - 1].dist : L;
      S.view = { x0: 0, x1: full || !(ln > 0) ? L : Math.min(L, Math.max(ln * 1.12, ln + 0.3)) }; S.selEv = null; S.ca = S.cb = null; S.next = "a";
    }
    /* ----- arquivos locais (modo avulso: sem vínculo com testes) ----- */
    function pick(lbl, id, cls) { return '<label class="sv-btn ' + (cls || "") + '" style="display:inline-block">' + lbl + '<input type="file" id="' + id + '" multiple accept=".sor,.zip,application/zip" style="display:none"></label>'; }
    function readBuf(f) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { no(new Error("Falha ao ler " + f.name)); }; r.readAsArrayBuffer(f); }); }
    async function addFiles(list) {
      var files = Array.prototype.slice.call(list || []), add = [], skip = [], first = !items.length;
      if (!files.length) return;
      S.msg = "Lendo arquivos..."; render();
      for (var k = 0; k < files.length; k++) {
        var f = files[k];
        try {
          var buf = await readBuf(f);
          if (/\.zip$/i.test(f.name)) {
            if (!window.JSZip) { skip.push(f.name + " (ZIP indisponível)"); continue; }
            var z = await window.JSZip.loadAsync(buf), nm = Object.keys(z.files).filter(function (n) { return !z.files[n].dir && /\.sor$/i.test(n) && !/(^|\/)__MACOSX/.test(n); });
            if (!nm.length) skip.push(f.name + " (sem .sor dentro)");
            for (var q = 0; q < nm.length; q++) add.push({ name: nm[q].split("/").pop(), buf: await z.files[nm[q]].async("arraybuffer") });
          } else if (/\.sor$/i.test(f.name)) add.push({ name: f.name, buf: buf });
          else skip.push(f.name + " (use .sor ou .zip)");
        } catch (e) { skip.push(f.name + " (" + (e && e.message || e) + ")"); }
      }
      add.forEach(function (a) { items.push(mkItem(a.name, a.buf)); });
      if (add.length && first) { S.i = 0; fit(); }
      else if (add.length) { applySel(); }
      S.msg = (add.length ? add.length + " curva(s) carregada(s). " : "") + (skip.length ? "Ignorado: " + skip.join("; ") + "." : "");
      render();
    }
    function landing() {
      var h = '<div class="sv-in"><div class="sv-h"><div class="sv-t">📈 Analisador de curvas <span style="font-weight:500;color:var(--mt);font-size:13px">· OTDR (.SOR)</span></div><button class="sv-btn" id="sv-x">✕ Fechar</button></div>' +
        '<div class="sv-card" id="sv-drop" style="text-align:center;padding:40px 16px;border:2px dashed var(--bd)"><div style="font-size:42px">📈</div><div style="font-size:16px;font-weight:800;margin:6px 0">Carregue as curvas para analisar</div>' +
        '<div style="font-size:12px;color:var(--mt);margin-bottom:14px">Arraste arquivos <b>.SOR</b> ou um <b>.ZIP</b> com vários arquivos para cá, ou escolha no computador.<br>Tudo é lido no seu navegador; nada é enviado nem salvo.</div>' + pick("📂 Escolher arquivos (.sor / .zip)", "sv-pick", "on") +
        (S.msg ? '<div class="sv-note" style="margin-top:12px">' + esc(S.msg) + "</div>" : "") + '</div>' + (cfg.standalone ? guiaCard(S.guia !== false) : "") +
        '<div class="sv-note">Com 2 ou mais curvas carregadas você pode compará-las: sobreposição no gráfico, leitura dupla nos cursores e tabela de eventos lado a lado, exportável em slides 16:9 e PowerPoint.</div></div>';
      root.innerHTML = h; bind0();
    }
    function bind0() {
      var x = document.getElementById("sv-x"); if (x) x.onclick = close;
      var p = document.getElementById("sv-pick"); if (p) p.onchange = function () { addFiles(p.files); };
      bindGuia();
    }
    function bindGuia() { var g = document.getElementById("sv-guia"), sm = g && g.querySelector("summary"); if (sm) sm.onclick = function () { S.guia = !g.open; }; }
    root.ondragover = function (e) { if (cfg.standalone) e.preventDefault(); };
    root.ondrop = function (e) { if (cfg.standalone && e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } };
    function render() {
      if (!items.length) { landing(); return; }
      var it = cur(), P = it.P, h = "";
      h += '<div class="sv-in"><div class="sv-h"><div class="sv-t">📈 ' + (cfg.standalone ? "Analisador de curvas" : "Análise de curva OTDR") + (cfg.title && !cfg.standalone ? ' <span style="font-weight:500;color:var(--mt);font-size:13px">· ' + esc(cfg.title) + "</span>" : "") + '</div><div style="display:flex;gap:6px;flex-wrap:wrap">' + (cfg.standalone ? pick("＋ Adicionar arquivos", "sv-add") : "") + '<button class="sv-btn" id="sv-x">✕ Fechar</button></div></div>';
      if (S.msg) h += '<div class="sv-note" style="margin:-4px 0 8px">' + esc(S.msg) + "</div>";
      if (items.length > 1 || cfg.standalone) {
        h += '<div class="sv-tabs">' + items.map(function (x, k) { return '<span style="display:inline-flex"><button class="sv-btn' + (k === S.i ? " on" : "") + '" data-tab="' + k + '"' + (cfg.standalone ? ' style="border-radius:6px 0 0 6px"' : "") + ">" + esc(x.name) + "</button>" + (cfg.standalone ? '<button class="sv-btn" data-rm="' + k + '" title="Remover esta curva" style="border-radius:0 6px 6px 0;border-left:0;padding:6px 8px">✕</button>' : "") + "</span>"; }).join("") + "</div>";
      }
      if (cfg.standalone) h += guiaCard(S.guia === true);
      if (!P.ok) {
        h += '<div class="sv-card"><div class="sv-f" style="border-color:#dc2626"><b>Não foi possível ler "' + esc(it.name) + '"</b><i>' + esc(P.erro) + "</i></div></div></div>";
        root.innerHTML = h; bind(); return;
      }
      var A = it.A, m = A.metricas, f = P.fxd, g = P.gen, su = P.sup;
      /* veredito */
      h += '<div class="sv-card"><div class="sv-lb">Análise automática</div><div class="sv-ver"><div class="sv-vb" style="color:' + COR[A.sev] + ";border-color:" + COR[A.sev] + ";background:" + COR[A.sev] + '18">' + ROT[A.sev] + '</div><div style="font-size:12px;color:var(--mt)">' + esc(it.name) + " · " + (f.comprimentoOnda || "") + " nm · pulso " + f.pulso + " ns · IOR " + f.ior.toFixed(4) + "</div></div>";
      h += '<div class="sv-k" style="margin-top:10px">' + [
        ["Comprimento (OTDR)", m.comprimento.toFixed(3) + " km"],
        ["Perda total", m.perdaTotal != null ? m.perdaTotal.toFixed(2) + " dB" : "—"],
        ["Atenuação média", m.attMedia != null ? m.attMedia.toFixed(3) + " dB/km" : "—"],
        ["ORL", m.orl ? m.orl.toFixed(1) + " dB" : "—"],
        ["Eventos", m.nEventos],
        ["Pior perda", m.pior ? m.pior.perda.toFixed(2) + " dB @ " + m.pior.dist.toFixed(2) + " km" : "—"],
        ["Pior reflectância", m.piorRefl ? m.piorRefl.refl.toFixed(1) + " dB @ " + m.piorRefl.dist.toFixed(2) + " km" : "—"],
        ["Faixa dinâmica", m.dinamica != null ? m.dinamica.toFixed(1) + " dB" : "—"]
      ].map(function (k) { return "<div><span>" + k[0] + "</span><b>" + k[1] + "</b></div>"; }).join("") + "</div>";
      h += '<div style="margin-top:10px">' + (A.findings.length ? A.findings.map(function (x) {
        return '<div class="sv-f" style="border-color:' + COR[x.sev] + '"' + (x.ev != null ? ' data-goev="' + x.ev + '" role="button" style="cursor:pointer"' : "") + "><b>" + (x.sev === "bad" ? "🔴 " : x.sev === "warn" ? "🟡 " : "🔵 ") + esc(x.titulo) + "</b><i>" + esc(x.det) + "</i></div>";
      }).join("") : '<div class="sv-f" style="border-color:' + COR.ok + '"><b>🟢 Nenhuma anomalia encontrada</b><i>Perdas de eventos, reflectâncias e atenuação da fibra dentro dos limites.</i></div>') + "</div>";
      h += '<div class="sv-note">Critérios automáticos: emenda ≥ ' + LIM.emenda.warn + " dB atenção / ≥ " + LIM.emenda.bad + " crítico · conector ≥ " + LIM.conector.warn + " / " + LIM.conector.bad + " dB · reflectância pior que " + LIM.reflet.warn + " / " + LIM.reflet.bad + " dB · fibra ≥ " + LIM.atenuacao(f.comprimentoOnda).warn + " / " + LIM.atenuacao(f.comprimentoOnda).bad + " dB/km. É um apoio à decisão: a interpretação final é do analista.</div></div>";
      /* comparação */
      var sameSet = items.map(function (x, k) { return k; }).filter(function (k) { return k !== S.i && items[k].P.ok; });
      if (sameSet.length || (cfg.others || []).length || S.cmpP) {
        var msL = msList(), wls = {}; items.forEach(function (q) { var w = wlOf(q); if (w) wls[w] = (wls[w] || 0) + 1; });
        h += '<div class="sv-card"><div class="sv-lb">Comparar curvas</div>';
        if (sameSet.length) {
          h += '<div class="sv-mq"><span style="font-size:12px;color:var(--mt)">Marque as curvas para comparar com <b style="color:#22A861">' + esc(it.name) + '</b> (' + msL.length + " de " + sameSet.length + ' marcada(s))</span><button class="sv-btn" id="sv-msa">Marcar todas</button><button class="sv-btn" id="sv-msn">Desmarcar todas</button>' +
            (Object.keys(wls).length > 1 ? Object.keys(wls).map(function (w) { return '<button class="sv-btn" data-mswl="' + w + '">Só ' + w + " nm (" + wls[w] + ")</button>"; }).join("") : "") + "</div>" +
            '<div class="sv-ms">' + items.map(function (q, k) {
              if (!q.P.ok) return "";
              if (k === S.i) return '<label class="on cur" style="--c:#22A861" title="Curva aberta (referência)"><i></i>' + esc(q.name) + " · aberta</label>";
              var on = !!S.ms[k] && msL.indexOf(k) >= 0, c = on ? msCol(k) : "#9aa0b4";
              return '<label class="' + (on ? "on" : "") + '" style="--c:' + c + '"><input type="checkbox" data-ms="' + k + '"' + (on ? " checked" : "") + ">" + esc(q.name) + "</label>";
            }).join("") + "</div>";
        }
        h += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px">' +
          ((cfg.others || []).length ? '<select id="sv-cmp"><option value="">— comparar com teste anterior deste trecho —</option>' + (cfg.others || []).map(function (o, k) { return '<option value="o:' + k + '"' + (S.cmpSel === "o:" + k ? " selected" : "") + ">" + esc(o.label) + "</option>"; }).join("") + "</select>" : "") +
          (S.cmpP ? '<button class="sv-btn' + (S.showCmp ? " on" : "") + '" id="sv-cmpt">' + (S.showCmp ? "Sobreposição ligada" : "Sobreposição desligada") + "</button>" : "") + "</div>" +
          (S.cmpMsg ? '<div class="sv-note">' + esc(S.cmpMsg) + "</div>" : "") +
          (S.cmpRes ? '<div style="margin-top:10px">' + (S.cmpRes.length ? S.cmpRes.map(function (x) { return '<div class="sv-f" style="border-color:' + COR[x.sev] + '"' + (x.ev != null ? ' data-goev="' + x.ev + '"' : "") + "><b>" + esc(x.titulo) + "</b><i>" + esc(x.det) + "</i></div>"; }).join("") : "") + "</div>" : "") + "</div>";
      }
      /* gráfico */
      h += '<div class="sv-card"><div class="sv-lb">Curva (nível relativo ao início da fibra)</div><div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px"><button class="sv-btn" id="sv-zi">＋ Zoom</button><button class="sv-btn" id="sv-zo">－ Zoom</button><button class="sv-btn" id="sv-zr">Fibra</button><button class="sv-btn" id="sv-zf">Tudo (com ruído)</button><button class="sv-btn" id="sv-ccl">Limpar cursores</button><button class="sv-btn" id="sv-png">⬇ PNG</button><button class="sv-btn" id="sv-csvt">⬇ Curva CSV</button></div>' +
        "" + (msList().length > 1 ? '<div class="sv-ro" style="margin:0 0 8px"><span style="color:#22A861"><b>━━</b> ' + esc(it.name) + "</span>" + msList().map(function (k) { return '<span style="color:' + msCol(k) + '"><b>━━</b> ' + esc(items[k].name) + "</span>"; }).join("") + "</div>" : S.cmpP ? '<div class="sv-ro" style="margin:0 0 8px"><span style="color:#22A861"><b>━━</b> ' + esc(it.name) + '</span><span style="color:#3B82F6"><b>━━</b> ' + esc(S.cmpName) + "</span></div>" : "") + '<div class="sv-cv"><canvas id="sv-cv"></canvas></div><div class="sv-ro" id="sv-ro"></div><div class="sv-note">Roda do mouse = zoom · arrastar = mover · clique = posiciona cursor A, depois B · duplo clique = voltar à fibra. Meça perda e atenuação entre A e B.</div></div>';
      /* eventos */
      var bi = null;
      if (items.length > 1) { var o = items[S.i === 0 ? 1 : 0]; if (o.P.ok && !S.cmpP) bi = bidir(P, o.P); }
      if (msList().length > 1) h += multiCard();
      if (S.cmpP) h += cmpCard();
      else {
      h += '<div class="sv-card"><div class="sv-lb">Tabela de eventos</div><div class="sv-tbw"><table class="sv-tb"><thead><tr><th>#</th><th>Tipo</th><th>Posição (km)</th><th>Perda (dB)</th>' + (bi ? "<th>Média LR/RL (dB)</th>" : "") + "<th>Reflect. (dB)</th><th>Atenuação trecho seguinte (dB/km)</th><th>Status</th></tr></thead><tbody>" +
        P.events.map(function (e, k) {
          var sv = A.evSev[k] || "ok", sec = A.secoes.filter(function (x) { return x.de === e.n; })[0];
          var hi30 = !e.fim_de_fibra && e.perda > 0.30;
          return '<tr class="ev" data-ev="' + k + '"' + (hi30 ? ' style="background:rgba(245,158,11,.16);box-shadow:inset 4px 0 #d97706"' : "") + '><td>' + e.n + "</td><td>" + tipoTxt(e) + "</td><td>" + e.dist.toFixed(3) + "</td><td" + (hi30 ? ' style="color:#d97706;font-weight:800"' : "") + ">" + (e.fim_de_fibra ? "—" : e.perda.toFixed(2) + (hi30 ? " ▲" : "")) + "</td>" + (bi ? "<td>" + (bi[k] ? bi[k].media.toFixed(2) : "—") + "</td>" : "") + "<td>" + (e.natureza !== "nrefl" && e.refl ? e.refl.toFixed(1) : "—") + "</td><td>" + (sec ? sec.att.toFixed(3) : "—") + '</td><td><span class="sv-chip" style="color:' + COR[sv] + ";border-color:" + COR[sv] + '">' + (sv === "ok" ? "OK" : sv === "bad" ? "CRÍTICO" : sv === "warn" ? "ATENÇÃO" : "INFO") + "</span></td></tr>";
        }).join("") + "</tbody></table></div>" + (bi ? '<div class="sv-note">Média bidirecional calculada entre as duas curvas deste teste (posições espelhadas).</div>' : "") + '<div style="margin-top:8px"><button class="sv-btn" id="sv-csve">⬇ Eventos CSV</button></div></div>';
      }
      /* relatório (1 ou várias curvas) */
      var okN = items.filter(function (q) { return q.P.ok; }).length, selN = msList().length + 1, sc2 = S.rsc === "all" && okN > 1 ? "all" : S.rsc === "one" ? "one" : selN > 1 ? "sel" : S.rsc === "all" && okN > 1 ? "all" : "one";
      h += '<div class="sv-card"><div class="sv-lb">Relatório de curvas — padrão TESTAR BARRAMENTO (16:9)</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px"><select id="sv-rsc"><option value="one"' + (sc2 === "one" ? " selected" : "") + ">Somente esta curva (" + esc(it.name) + ")</option>" + (selN > 1 ? '<option value="sel"' + (sc2 === "sel" ? " selected" : "") + ">Curvas selecionadas (" + selN + ")</option>" : "") + (okN > 1 ? '<option value="all"' + (sc2 === "all" ? " selected" : "") + ">Todas as curvas (" + okN + ")</option>" : "") + "</select></div>" +
        '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="sv-btn on" id="sv-rsh">📤 Compartilhar relatório (PDF)</button><button class="sv-btn" id="sv-rpp">⬇ PowerPoint (.pptx)</button><button class="sv-btn" id="sv-rpd">⬇ PDF</button><button class="sv-btn" id="sv-rpn">⬇ PNG 16:9</button></div>' +
        '<div class="sv-note">Mesmo modelo do comparativo: marca, resumo (comprimento de onda, pulso, comprimento total, perda, atenuação média, eventos e MELHORIA), dados completos do arquivo, tabela com todos os eventos (acima de 0,30 dB em destaque) e página final com a curva ilustrada e os piores eventos.' + (okN > 1 ? " Com várias curvas, cada página traz até duas fibras lado a lado." : "") + '</div><div class="sv-note" id="sv-rpm"></div></div>';
      /* parâmetros */
        var pr = paramList(it.name, P);
      h += '<div class="sv-card"><div class="sv-lb">Dados do arquivo (leitura completa)</div><div class="sv-pg">' + pr.map(function (r) { return "<div><span>" + esc(r[0]) + "</span><b>" + esc(r[1]) + "</b></div>"; }).join("") + "</div></div></div>";
      root.innerHTML = h; bind(); draw();
    }


    function multiCard() {
      var L = [S.i].concat(msList()), base = cur();
      var bm = base.A ? base.A.metricas : null;
      var rows = L.map(function (k) {
        var q = items[k], A = q.A || (q.A = analyze(q.P, {})), m = A.metricas, c = k === S.i ? "#22A861" : msCol(k), d = bm && m.perdaTotal != null && bm.perdaTotal != null ? m.perdaTotal - bm.perdaTotal : null;
        return "<tr" + (k === S.i ? "" : ' class="ev" data-gotab="' + k + '" title="Abrir esta curva"') + '><td><i style="display:inline-block;width:14px;height:4px;border-radius:2px;background:' + c + ';margin-right:6px;vertical-align:middle"></i><b>' + esc(q.name) + "</b>" + (k === S.i ? " (aberta)" : "") + "</td><td>" + (wlOf(q) || "—") + "</td><td>" + m.comprimento.toFixed(3) + "</td><td>" + (m.perdaTotal != null ? m.perdaTotal.toFixed(2) : "—") + "</td><td>" + (k === S.i || d == null ? "—" : (d > 0 ? "+" : "") + d.toFixed(2)) + "</td><td>" + (m.attMedia != null ? m.attMedia.toFixed(3) : "—") + "</td><td>" + m.nEventos + "</td><td>" + (m.pior ? m.pior.perda.toFixed(2) + " dB @ " + m.pior.dist.toFixed(2) + " km" : "—") + '</td><td><span class="sv-chip" style="color:' + COR[A.sev] + ";border-color:" + COR[A.sev] + '">' + ROT[A.sev] + "</span></td></tr>";
      }).join("");
      return '<div class="sv-card"><div class="sv-lb">Comparativo das curvas selecionadas (' + L.length + ')</div><div class="sv-tbw"><table class="sv-tb"><thead><tr><th>Curva</th><th>λ (nm)</th><th>Comprimento (km)</th><th>Perda total (dB)</th><th>Δ perda × aberta</th><th>Atenuação (dB/km)</th><th>Eventos</th><th>Pior evento</th><th>Análise</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
        '<div class="sv-note">Todas as curvas marcadas aparecem sobrepostas no gráfico. Clique numa linha para abrir a curva. Para a tabela de eventos lado a lado, deixe só uma curva marcada. O relatório 16:9 pode sair com as curvas selecionadas.</div></div>';
    }
    /* ----- comparação lado a lado ----- */
    function tipoCurto(e) { return e.fim_de_fibra ? "Fim" : e.natureza === "nrefl" ? "Emenda" : e.natureza === "refl" ? "Reflexão" : "Refl. satur."; }
    function pairRows() {
      var P = cur().P, C = S.cmpP, ea = P.events, eb = C.events, la = ea.length ? ea[ea.length - 1].dist : 0, lb = eb.length ? eb[eb.length - 1].dist : 0;
      var tol = Math.max(0.05, 0.005 * Math.max(la, lb)), used = {}, rows = [];
      ea.forEach(function (e, i) { var best = -1, bd = 1e9; eb.forEach(function (f, j) { var d = Math.abs(f.dist - e.dist); if (d < bd && !used[j]) { bd = d; best = j; } }); if (best >= 0 && bd <= tol) { used[best] = 1; rows.push({ a: e, b: eb[best], ai: i, bi: best }); } else rows.push({ a: e, b: null, ai: i, bi: -1 }); });
      eb.forEach(function (f, j) { if (!used[j]) rows.push({ a: null, b: f, ai: -1, bi: j }); });
      rows.sort(function (x, y) { return (x.a ? x.a.dist : x.b.dist) - (y.a ? y.a.dist : y.b.dist); });
      return { rows: rows, tol: tol };
    }
    function cellData(e, AA) {
      if (!e) return null;
      var sec = AA && AA.secoes.filter(function (x) { return x.de === e.n; })[0];
      return { n: e.n, tipo: tipoCurto(e), pos: e.dist, perda: e.fim_de_fibra ? null : e.perda, refl: e.natureza !== "nrefl" && e.refl ? e.refl : null, att: sec ? sec.att : null };
    }
    function cmpData() {
      var pr = pairRows(), A = cur().A;
      return { tol: pr.tol, rows: pr.rows.map(function (r) {
        var a = cellData(r.a, A), b = cellData(r.b, S.cmpA), dp = a && b && a.perda != null && b.perda != null ? a.perda - b.perda : null, dx = a && b ? (a.pos - b.pos) * 1000 : null;
        return { a: a, b: b, dp: dp, dx: dx, ai: r.ai };
      }) };
    }
    function f2c(v, d) { return v == null ? "—" : v.toFixed(d); }
    function sg2(v, d) { return v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(d); }
    function cmpCard() {
      var D = cmpData(), A = cur().A, na = cur().name, nb = S.cmpName, CA = "#22A861", CB = "#3B82F6";
      function side(c, col) { return c ? "<td style='border-left:2px solid " + col + "'>" + c.tipo + " " + c.n + "</td><td>" + c.pos.toFixed(3) + "</td><td" + (c.perda != null && c.perda > 0.30 ? " style='background:rgba(245,158,11,.18);color:#d97706;font-weight:800'" : "") + ">" + f2c(c.perda, 2) + (c.perda != null && c.perda > 0.30 ? " ▲" : "") + "</td><td>" + f2c(c.refl, 1) + "</td><td>" + f2c(c.att, 3) + "</td>" : "<td colspan='5' style='border-left:2px solid " + col + ";color:var(--mt);text-align:center'>— não encontrado nesta curva —</td>"; }
      var h = '<div class="sv-card"><div class="sv-lb">Tabela de eventos — lado a lado</div><div class="sv-tbw"><table class="sv-tb"><thead><tr><th style="border-bottom:3px solid ' + CA + ';color:' + CA + '" colspan="5">' + lbl1() + ' · ' + esc(na) + '</th><th style="border-bottom:3px solid ' + CB + ';color:' + CB + ';border-left:2px solid ' + CB + '" colspan="5">' + lbl2() + ' · ' + esc(nb) + '</th><th colspan="2" style="border-left:2px solid var(--bd)">DIFERENÇA</th></tr>' +
        '<tr><th style="border-left:2px solid ' + CA + '">Evento</th><th>Pos. (km)</th><th>Perda (dB)</th><th>Refl. (dB)</th><th>Atenuação (dB/km)</th><th style="border-left:2px solid ' + CB + '">Evento</th><th>Pos. (km)</th><th>Perda (dB)</th><th>Refl. (dB)</th><th>Atenuação (dB/km)</th><th style="border-left:2px solid var(--bd)">Δ perda (dB)</th><th>Δ pos. (m)</th></tr></thead><tbody>' +
        D.rows.map(function (r) {
          var big = r.dp != null && Math.abs(r.dp) >= 0.15, c = big ? "#ca8a04" : "var(--tx)";
          return "<tr" + (r.ai >= 0 ? ' class="ev" data-ev="' + r.ai + '"' : "") + ">" + side(r.a, CA) + side(r.b, CB) + "<td style='border-left:2px solid var(--bd);font-weight:700;color:" + c + "'>" + sg2(r.dp, 2) + "</td><td>" + sg2(r.dx, 0) + "</td></tr>";
        }).join("") + "</tbody></table></div>" +
        '<div class="sv-note">Δ = ' + lbl1().toLowerCase() + ' − ' + lbl2().toLowerCase() + '. Eventos pareados pela posição (tolerância ' + (D.tol * 1000).toFixed(0) + ' m). Diferenças de perda ≥ 0,15 dB ficam em amarelo; perdas acima de 0,30 dB marcadas com ▲.</div>' +
        '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap"><button class="sv-btn on" id="sv-shc">📤 Compartilhar relatório (PDF)</button><button class="sv-btn" id="sv-pptc">⬇ PowerPoint (.pptx)</button><button class="sv-btn" id="sv-pdfc">⬇ PDF</button><button class="sv-btn" id="sv-pngc">⬇ PNG 16:9</button><button class="sv-btn" id="sv-csvc">⬇ CSV lado a lado</button><button class="sv-btn" id="sv-csve">⬇ Eventos CSV (atual)</button></div><div class="sv-note" id="sv-shm"></div></div>';
      return h;
    }
    function lbl1() { return S.cmpSel && String(S.cmpSel).indexOf("i:") === 0 ? "FIBRA " + (S.i + 1) : "ATUAL"; }
    function lbl2() { return S.cmpSel && String(S.cmpSel).indexOf("i:") === 0 ? "FIBRA " + (+String(S.cmpSel).slice(2) + 1) : "COMPARADA"; }
    /* relatório em slides 16:9 (1920x1080 = padrão "Widescreen" do PowerPoint) */
    var MELH = 0.50, HI = 0.30;
    function melhoria(PP) { var ev = PP.events.filter(function (e) { return !e.fim_de_fibra && e.perda > MELH; }); return { soma: ev.reduce(function (a, e) { return a + e.perda; }, 0), n: ev.length }; }
    function slidesFibers(list, logo, pg) {
      var W = 1920, H = 1080, M = 40, CA = "#22A861", CB = "#3B82F6", TX = "#13202b", MT = "#566679", BD = "#d3dce6", TEAL = "#FFD919", FN = "Inter,system-ui,sans-serif";
      var two = list.length > 1, P = list[0].P, A = list[0].A, na = list[0].name, l1 = list[0].label, C = two ? list[1].P : null, B = two ? list[1].A : null, nb = two ? list[1].name : "", l2 = two ? list[1].label : "", out = [], total = 0, x;
      var when = new Date().toLocaleString("pt-BR"), cw = two ? (W - 2 * M - 40) / 2 : W - 2 * M, TOP = 118, BOT = H - 50;
      function mk() { var cv = document.createElement("canvas"); cv.width = W; cv.height = H; var c = cv.getContext("2d"); c.fillStyle = "#ffffff"; c.fillRect(0, 0, W, H); c.textBaseline = "middle"; return { cv: cv, x: c }; }
      var mx = mk().x;
      function fit(c, t, w) { t = String(t == null ? "" : t); if (c.measureText(t).width <= w) return t; while (t.length > 1 && c.measureText(t + "…").width > w) t = t.slice(0, -1); return t + "…"; }
      function wrap(t, w, font) { mx.font = font; var ws = String(t == null ? "" : t).split(/\s+/), ln = [], c = ""; ws.forEach(function (wd) { var tt = c ? c + " " + wd : wd; if (mx.measureText(tt).width > w && c) { ln.push(c); c = wd; } else c = tt; }); if (c) ln.push(c); return ln.length ? ln : [""]; }
      function rr(c, x0, y0, w, h, r) { c.beginPath(); c.moveTo(x0 + r, y0); c.arcTo(x0 + w, y0, x0 + w, y0 + h, r); c.arcTo(x0 + w, y0 + h, x0, y0 + h, r); c.arcTo(x0, y0 + h, x0, y0, r); c.arcTo(x0, y0, x0 + w, y0, r); c.closePath(); }
      function head(c, idx) {
        c.fillStyle = "#ffffff"; c.fillRect(0, 0, W, 96); c.fillStyle = TEAL; c.fillRect(0, 94, W, 6);
        var xx = M;
        if (logo) { var lh = 34, lw = logo.width * lh / logo.height; try { c.drawImage(logo, xx, 31, lw, lh); xx += lw + 18; c.fillStyle = BD; c.fillRect(xx, 24, 2, 48); xx += 20; } catch (e) { } }
        
        c.textAlign = "left"; c.fillStyle = TX; c.font = "800 28px " + FN; c.fillText("TESTAR BARRAMENTO", xx, 38);
        c.fillStyle = MT; c.font = "500 16px " + FN; c.fillText("Validação de Campo — Rede DWDM", xx, 66);
        c.textAlign = "right"; c.fillStyle = TX; c.font = "800 22px " + FN; c.fillText("RELATÓRIO DE CURVAS OTDR", W - M, 36);
        c.fillStyle = MT; c.font = "500 15px " + FN; c.fillText(fit(c, (cfg.title ? cfg.title + "  ·  " : "") + "emitido em " + when + "   ·   página " + idx + "/" + total, 900), W - M, 66);
      }
      function stTxt(sv) { return sv === "ok" ? "OK" : sv === "bad" ? "CRÍTICO" : sv === "warn" ? "ATENÇÃO" : "INFO"; }
      function blocksFor(color, label, name, PP, AA) {
        var Bk = [], f = PP.fxd, m = AA.metricas, mh = melhoria(PP);
        function title(t) { return { h: 34, need: 96, d: function (x0, y) { x.textAlign = "left"; x.fillStyle = color; x.font = "800 14px " + FN; x.fillText(t, x0, y + 16); x.fillRect(x0, y + 27, cw, 2); } }; }
        Bk.push({ h: 58, d: function (x0, y) { x.fillStyle = color; x.fillRect(x0, y, cw, 50); x.fillStyle = "#fff"; x.textAlign = "left"; x.font = "800 22px " + FN; x.fillText(fit(x, label + "  ·  " + name, cw - 24), x0 + 14, y + 26); } });
        /* resumo: comprimento de onda, pulso, comprimento total, perda, atenuação média, eventos, MELHORIA */
        Bk.push({ h: 150, d: function (x0, y) {
          var bw = (cw - 30) / 4, k = [["Comprimento de onda", (f.comprimentoOnda || "—") + " nm"], ["Pulso", f.pulso + " ns"], ["Comprimento total medido", m.comprimento.toFixed(3) + " km"], ["Perda total", m.perdaTotal != null ? m.perdaTotal.toFixed(2) + " dB" : "—"], ["Atenuação média", m.attMedia != null ? m.attMedia.toFixed(3) + " dB/km" : "—"], ["Quantidade de eventos", String(m.nEventos)]];
          k.forEach(function (it, i) { var bx = x0 + (i % 4) * (bw + 10), by = y + Math.floor(i / 4) * 72; x.fillStyle = "#f1f5f9"; x.fillRect(bx, by, bw, 64); x.textAlign = "left"; x.fillStyle = MT; x.font = "600 12px " + FN; x.fillText(it[0].toUpperCase(), bx + 12, by + 18); x.fillStyle = TX; x.font = "800 21px " + FN; x.fillText(fit(x, it[1], bw - 20), bx + 12, by + 44); });
          var bx = x0 + 2 * (bw + 10), by = y + 72, ww = 2 * bw + 10, ok = mh.n === 0, mc = ok ? "#16a34a" : "#dc2626";
          x.fillStyle = ok ? "#dcfce7" : "#fee2e2"; x.fillRect(bx, by, ww, 64); x.fillStyle = mc; x.fillRect(bx, by, 6, 64);
          x.textAlign = "left"; x.font = "800 12px " + FN; x.fillText("MELHORIA  (soma das perdas de eventos acima de 0,50 dB)", bx + 16, by + 18);
          x.font = "800 24px " + FN; var vt = mh.soma.toFixed(2) + " dB"; x.fillText(vt, bx + 16, by + 45); var vw = x.measureText(vt).width;
          x.fillStyle = TX; x.font = "600 15px " + FN; x.fillText(ok ? "nenhum evento acima de 0,50 dB" : mh.n + " evento(s) a corrigir", bx + 30 + vw, by + 45);
        } });
        /* dados do arquivo — leitura completa */
        Bk.push(title("DADOS DO ARQUIVO (LEITURA COMPLETA)"));
        var pl = paramList(name, PP), half = cw / 2 - 10, pend = null;
        function pairRow(l, r) { Bk.push({ h: 26, d: function (x0, y) { [l, r].forEach(function (it, i) { if (!it) return; var cx = x0 + i * (cw / 2 + 10); x.textAlign = "left"; x.fillStyle = MT; x.font = "500 14px " + FN; x.fillText(it[0], cx, y + 13); x.textAlign = "right"; x.fillStyle = TX; x.font = "700 14px " + FN; x.fillText(String(it[1]), cx + half, y + 13); }); x.strokeStyle = BD; x.lineWidth = 1; x.setLineDash([3, 3]); x.beginPath(); x.moveTo(x0, y + 25); x.lineTo(x0 + cw, y + 25); x.stroke(); x.setLineDash([]); } }); }
        pl.forEach(function (it) {
          mx.font = "500 14px " + FN; var lw = mx.measureText(it[0]).width; mx.font = "700 14px " + FN; var vw = mx.measureText(String(it[1])).width;
          if (lw + vw + 20 <= half) { if (pend) { pairRow(pend, it); pend = null; } else pend = it; }
          else {
            if (pend) { pairRow(pend, null); pend = null; }
            var ln = wrap(it[1], cw - 200, "700 14px " + FN);
            Bk.push({ h: ln.length * 20 + 8, d: function (x0, y) { x.textAlign = "left"; x.fillStyle = MT; x.font = "500 14px " + FN; x.fillText(it[0], x0, y + 13); x.fillStyle = TX; x.font = "700 14px " + FN; ln.forEach(function (t, i) { x.fillText(t, x0 + 190, y + 13 + i * 20); }); x.strokeStyle = BD; x.setLineDash([3, 3]); x.beginPath(); x.moveTo(x0, y + ln.length * 20 + 7); x.lineTo(x0 + cw, y + ln.length * 20 + 7); x.stroke(); x.setLineDash([]); } });
          }
        });
        if (pend) pairRow(pend, null);
        Bk.push({ h: 12, sp: 1, d: function () { } });
        /* tabela de eventos — todos */
        Bk.push(title("TABELA DE EVENTOS (" + PP.events.length + ")"));
        var sf0 = cw / ((W - 2 * M - 40) / 2), cols = [44, 150, 116, 112, 112, 112, 0].map(function (c) { return c * sf0; }); cols[6] = cw - cols.slice(0, 6).reduce(function (a, c) { return a + c; }, 0);
        var xsR = [0]; cols.forEach(function (c, i) { xsR.push(xsR[i] + c); });
        var hdr = { h: 28, hdr: 1, d: function (x0, y) { x.fillStyle = "#e9eef3"; x.fillRect(x0, y, cw, 28); x.fillStyle = MT; x.font = "700 12px " + FN; x.textAlign = "center"; ["#", "Tipo", "Pos. (km)", "Perda (dB)", "Refl. (dB)", "Atenuação (dB/km)", "Status"].forEach(function (t, i) { x.fillText(t, x0 + (xsR[i] + xsR[i + 1]) / 2, y + 15); }); } };
        Bk.push(hdr);
        PP.events.forEach(function (e, k) {
          var sv = AA.evSev[k] || "ok", sec = AA.secoes.filter(function (q) { return q.de === e.n; })[0], hi = !e.fim_de_fibra && e.perda > HI, hh = !e.fim_de_fibra && e.perda > MELH;
          Bk.push({ h: 29, ev: 1, d: function (x0, y) {
            if (hi) { x.fillStyle = hh ? "#fee2e2" : "#fef3c7"; x.fillRect(x0, y, cw, 29); x.fillStyle = hh ? "#dc2626" : "#d97706"; x.fillRect(x0, y, 5, 29); } else if (k % 2) { x.fillStyle = "#f6f8fa"; x.fillRect(x0, y, cw, 29); }
            var v = [String(e.n), tipoCurto(e), e.dist.toFixed(3), e.fim_de_fibra ? "—" : e.perda.toFixed(2), e.natureza !== "nrefl" && e.refl ? e.refl.toFixed(1) : "—", sec ? sec.att.toFixed(3) : "—", stTxt(sv)];
            v.forEach(function (t, i) { x.textAlign = "center"; x.fillStyle = i === 6 ? COR[sv] : i === 3 && hi ? (hh ? "#b91c1c" : "#b45309") : TX; x.font = (i === 6 || (i === 3 && hi) ? "800 " : "500 ") + "15px " + FN; x.fillText(t + (i === 3 && hi ? " ▲" : ""), x0 + (xsR[i] + xsR[i + 1]) / 2, y + 15); });
          } });
        });
        Bk.hdr = hdr; Bk.cont = function (x0, y) { x.fillStyle = color + "1a"; x.fillRect(x0, y, cw, 34); x.fillStyle = color; x.fillRect(x0, y, 5, 34); x.textAlign = "left"; x.font = "800 16px " + FN; x.fillText(fit(x, label + "  ·  " + name + "  (continuação)", cw - 24), x0 + 14, y + 18); };
        return Bk;
      }
      function paginate(Bk) {
        var pgs = [[]], y = TOP, inTab = false;
        Bk.forEach(function (b) {
          if (b.hdr) inTab = true;
          if (y + Math.max(b.h, b.need || 0) > BOT) {
            pgs.push([]); y = TOP; pgs[pgs.length - 1].push({ d: Bk.cont, y: y }); y += 42;
            if (b.sp) return;
            if (b.ev && inTab) { pgs[pgs.length - 1].push({ d: Bk.hdr.d, y: y }); y += Bk.hdr.h; }
          }
          pgs[pgs.length - 1].push({ d: b.d, y: y }); y += b.h;
        });
        return pgs;
      }
      var pA = paginate(blocksFor(CA, l1, na, P, A)), pB = two ? paginate(blocksFor(CB, l2, nb, C, B)) : [];
      var nCol = Math.max(pA.length, pB.length), off = pg && pg.off || 0; total = pg && pg.tot ? pg.tot : nCol + 1;
      for (var fp = 0; fp < nCol; fp++) {
        var sf = mk(); x = sf.x; head(x, off + fp + 1);
        (pA[fp] || []).forEach(function (it) { it.d(M, it.y); });
        (pB[fp] || []).forEach(function (it) { it.d(M + cw + 40, it.y); });
        if (two) { x.strokeStyle = BD; x.lineWidth = 1; x.beginPath(); x.moveTo(W / 2, TOP); x.lineTo(W / 2, BOT); x.stroke(); }
        x.fillStyle = TEAL; x.fillRect(0, H - 34, W, 34);
        x.fillStyle = "#000000"; x.font = "600 13px " + FN; x.textAlign = "left";
        x.fillText("▲ amarelo: perda acima de 0,30 dB   ·   ▲ vermelho: perda acima de 0,50 dB (entra na MELHORIA)   ·   Análise de apoio — a interpretação final é do analista.", M, H - 17);
        x.textAlign = "right"; x.fillText("TESTAR BARRAMENTO · Validação de Campo — Rede DWDM", W - M, H - 17);
        out.push(sf.cv);
      }
      /* ---- página final: curvas ilustrativas com os piores eventos de cada fibra ---- */
      var sc = mk(); x = sc.x; head(x, off + nCol + 1);
      function footer() { x.fillStyle = TEAL; x.fillRect(0, H - 34, W, 34); x.fillStyle = "#000000"; x.font = "600 13px " + FN; x.textAlign = "left"; x.fillText("Ilustração das curvas (nível relativo ao início de cada fibra). Marcados: os 3 piores eventos de cada fibra. Análise de apoio — a interpretação final é do analista.", M, H - 17); x.textAlign = "right"; x.fillText("TESTAR BARRAMENTO · Validação de Campo — Rede DWDM", W - M, H - 17); }
      x.textAlign = "left"; x.fillStyle = TX; x.font = "800 22px " + FN; x.fillText("CURVAS — VISÃO ILUSTRATIVA", M, 136);
      [[CA, l1 + " · " + na]].concat(two ? [[CB, l2 + " · " + nb]] : []).forEach(function (lg, i) { var lx = M + 420 + i * 560; x.fillStyle = lg[0]; x.fillRect(lx, 132, 46, 6); x.fillStyle = TX; x.font = "700 16px " + FN; x.fillText(fit(x, lg[1], 480), lx + 58, 136); });
      function worst(PP) { return PP.events.map(function (e, k) { return { e: e, k: k }; }).filter(function (o) { return !o.e.fim_de_fibra && o.e.perda > 0; }).sort(function (a, b) { return b.e.perda - a.e.perda; }); }
      var wA = worst(P), wB = two ? worst(C) : [];
      var g = { l: M + 70, t: 170, w: 1340, h: 790 };
      function lenOf(PP) { var ev = PP.events; return ev.length ? ev[ev.length - 1].dist : PP.trace.n * PP.trace.dx; }
      var Lmax = Math.max(lenOf(P), two ? lenOf(C) : 0) * 1.04 || 1;
      function rng(PP) { var tr = PP.trace, L = lenOf(PP), i0 = Math.floor(L * 0.01 / tr.dx), i1 = Math.min(tr.n - 1, Math.floor(L * 0.985 / tr.dx)), lo = 1e9, hi = -1e9; for (var i = i0; i <= i1; i++) { var v = tr.y[i]; if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; }
      var ra = rng(P), rb = two ? rng(C) : ra, ylo = Math.min(ra[0], rb[0]), yhi = Math.max(ra[1], rb[1]), pad = Math.max(1, (yhi - ylo) * 0.12); ylo -= pad; yhi += pad * 1.6;
      function cx(v) { return g.l + v / Lmax * g.w; } function cy(v) { return g.t + (1 - (v - ylo) / (yhi - ylo)) * g.h; }
      x.fillStyle = "#f8fafc"; x.fillRect(g.l, g.t, g.w, g.h); x.strokeStyle = BD; x.lineWidth = 1; x.strokeRect(g.l, g.t, g.w, g.h);
      var tX = ticks(0, Lmax, 10), tY = ticks(ylo, yhi, 8);
      x.font = "500 14px " + FN; x.fillStyle = MT;
      tX.v.forEach(function (v) { var X = cx(v); x.strokeStyle = "#e2e8f0"; x.beginPath(); x.moveTo(X, g.t); x.lineTo(X, g.t + g.h); x.stroke(); x.textAlign = "center"; x.fillText(+v.toFixed(3) + "", X, g.t + g.h + 20); });
      tY.v.forEach(function (v) { var Y = cy(v); x.strokeStyle = "#e2e8f0"; x.beginPath(); x.moveTo(g.l, Y); x.lineTo(g.l + g.w, Y); x.stroke(); x.textAlign = "right"; x.fillText(+v.toFixed(2) + "", g.l - 10, Y); });
      x.textAlign = "center"; x.fillText("distância (km)", g.l + g.w / 2, g.t + g.h + 44); x.save(); x.translate(M + 14, g.t + g.h / 2); x.rotate(-Math.PI / 2); x.fillText("nível (dB)", 0, 0); x.restore();
      function trace(PP, col) {
        var tr = PP.trace, L = Math.min(lenOf(PP) * 1.01, Lmax), i1 = Math.min(tr.n - 1, Math.floor(L / tr.dx)), ncol = Math.max(1, Math.floor(cx(L) - g.l)), per = (i1 + 1) / ncol;
        x.save(); x.beginPath(); x.rect(g.l, g.t, g.w, g.h); x.clip(); x.beginPath(); x.strokeStyle = col; x.lineWidth = 3; x.lineJoin = "round"; x.lineCap = "round";
        if (per <= 1.5) { for (var i = 0; i <= i1; i++) { var X = cx(i * tr.dx), Y = cy(tr.y[i]); i ? x.lineTo(X, Y) : x.moveTo(X, Y); } }
        else { for (var c = 0; c < ncol; c++) { var a = Math.floor(c * per), b = Math.min(i1, Math.floor((c + 1) * per)), lo = 1e9, hi = -1e9; for (var k = a; k <= b; k++) { var v = tr.y[k]; if (v < lo) lo = v; if (v > hi) hi = v; } var X2 = g.l + c + 0.5; c ? x.lineTo(X2, cy(hi)) : x.moveTo(X2, cy(hi)); x.lineTo(X2, cy(lo)); } }
        x.stroke(); x.restore();
      }
      if (two) trace(C, CB); trace(P, CA);
      /* marcações dos piores eventos */
      var tags = [];
      [[wA.slice(0, 3), P, CA, "F1"]].concat(two ? [[wB.slice(0, 3), C, CB, "F2"]] : []).forEach(function (grp, gi) {
        grp[0].forEach(function (o, r) {
          var e = o.e, X = cx(e.dist), tr = grp[1].trace, Y = cy(tr.y[Math.max(0, Math.min(tr.n - 1, Math.round(e.dist / tr.dx)))]);
          var hc = e.perda > MELH ? "#dc2626" : e.perda > HI ? "#d97706" : grp[2];
          x.save(); x.beginPath(); x.rect(g.l, g.t, g.w, g.h); x.clip();
          x.strokeStyle = hc; x.lineWidth = 2; x.setLineDash([6, 5]); x.beginPath(); x.moveTo(X, g.t + 6); x.lineTo(X, g.t + g.h); x.stroke(); x.setLineDash([]);
          x.fillStyle = "#ffffff"; x.beginPath(); x.arc(X, Y, 11, 0, 6.2832); x.fill(); x.strokeStyle = hc; x.lineWidth = 4; x.stroke(); x.fillStyle = grp[2]; x.beginPath(); x.arc(X, Y, 4.5, 0, 6.2832); x.fill(); x.restore();
          tags.push({ X: X, txt: (gi ? l2 : l1).replace("FIBRA ", "F") + " · ev " + e.n + " · " + e.perda.toFixed(2).replace(".", ",") + " dB", sub: e.dist.toFixed(3).replace(".", ",") + " km", col: grp[2], hc: hc });
        });
      });
      /* etiquetas em faixas para não sobrepor */
      tags.sort(function (a, b) { return a.X - b.X; });
      var lanes = []; x.font = "800 15px " + FN;
      tags.forEach(function (t) {
        var w = Math.max(x.measureText(t.txt).width, 90) + 22, lx = Math.min(Math.max(t.X - w / 2, g.l + 4), g.l + g.w - w - 4), ln = 0;
        while (lanes[ln] != null && lanes[ln] > lx - 8) ln++; lanes[ln] = lx + w;
        var ly = g.t + 12 + ln * 56;
        x.fillStyle = "#ffffff"; rr(x, lx, ly, w, 46, 8); x.fill(); x.lineWidth = 2.5; x.strokeStyle = t.hc; rr(x, lx, ly, w, 46, 8); x.stroke(); x.fillStyle = t.col; x.fillRect(lx, ly + 8, 5, 30);
        x.textAlign = "left"; x.fillStyle = TX; x.font = "800 15px " + FN; x.fillText(t.txt, lx + 12, ly + 16); x.fillStyle = MT; x.font = "600 13px " + FN; x.fillText(t.sub, lx + 12, ly + 34); x.font = "800 15px " + FN;
      });
      /* painel: piores eventos */
      var px = g.l + g.w + 40, pw = W - M - px, py = 170;
      [[wA, CA, l1, na, P]].concat(two ? [[wB, CB, l2, nb, C]] : []).forEach(function (grp, gi) {
        var y0 = py + gi * 410, mh = melhoria(grp[4]);
        x.fillStyle = grp[1]; x.fillRect(px, y0, pw, 40); x.fillStyle = "#fff"; x.textAlign = "left"; x.font = "800 16px " + FN; x.fillText(fit(x, grp[2] + " · " + grp[3], pw - 20), px + 12, y0 + 21);
        x.fillStyle = TX; x.font = "800 13px " + FN; x.fillText("PIORES EVENTOS", px, y0 + 62);
        var top = grp[0].slice(0, 6);
        if (!top.length) { x.fillStyle = MT; x.font = "500 14px " + FN; x.fillText("Sem eventos com perda.", px, y0 + 90); }
        top.forEach(function (o, r) {
          var e = o.e, yy = y0 + 76 + r * 40, hc = e.perda > MELH ? "#dc2626" : e.perda > HI ? "#d97706" : MT;
          x.fillStyle = e.perda > MELH ? "#fee2e2" : e.perda > HI ? "#fef3c7" : "#f1f5f9"; x.fillRect(px, yy, pw, 34); x.fillStyle = hc; x.fillRect(px, yy, 5, 34);
          x.textAlign = "left"; x.fillStyle = TX; x.font = "700 15px " + FN; x.fillText((r + 1) + ".  ev " + e.n + " · " + tipoCurto(e), px + 14, yy + 17);
          x.textAlign = "right"; x.fillStyle = MT; x.font = "500 14px " + FN; x.fillText(e.dist.toFixed(3) + " km", px + pw - 96, yy + 17); x.fillStyle = hc; x.font = "800 16px " + FN; x.fillText(e.perda.toFixed(2) + (e.perda > HI ? " ▲" : ""), px + pw - 12, yy + 17);
        });
        var yb = y0 + 76 + 6 * 40 + 8, ok = mh.n === 0; x.fillStyle = ok ? "#dcfce7" : "#fee2e2"; x.fillRect(px, yb, pw, 44); x.fillStyle = ok ? "#16a34a" : "#dc2626"; x.fillRect(px, yb, 5, 44);
        x.textAlign = "left"; x.font = "800 14px " + FN; x.fillText("MELHORIA: " + mh.soma.toFixed(2) + " dB", px + 14, yb + 16); x.fillStyle = TX; x.font = "500 13px " + FN; x.fillText(ok ? "nenhum evento acima de 0,50 dB" : mh.n + " evento(s) acima de 0,50 dB", px + 14, yb + 33);
      });
      footer();
      out.push(sc.cv);
      return out;
    }
    /* relatório para 1 ou várias curvas: 1 fibra = página inteira; 2 fibras = lado a lado; 3+ = de 2 em 2 (a última pode ficar sozinha) */
    function fibList() { var r = []; items.forEach(function (it, k) { if (it.P.ok) r.push({ idx: k, P: it.P, A: it.A || analyze(it.P, {}), name: it.name, label: "FIBRA " + (k + 1) }); }); return r; }
    function slidesAll(list, logo) {
      var groups = [], i; for (i = 0; i < list.length; i += 2) groups.push(list.slice(i, i + 2));
      var cnt = groups.map(function (g) { return slidesFibers(g, logo, { off: 0, tot: 99 }).length; }), tot = cnt.reduce(function (a, c) { return a + c; }, 0), off = 0, out = [];
      groups.forEach(function (g, gi) { out = out.concat(slidesFibers(g, logo, { off: off, tot: tot })); off += cnt[gi]; });
      return out;
    }
    function slidesCmp(logo) {
      var o = cur(); return slidesAll([{ P: o.P, A: o.A, name: o.name, label: lbl1() }, { P: S.cmpP, A: S.cmpA, name: S.cmpName, label: lbl2() }], logo);
    }
    function exportRep(mode) {
      var list = fibList(), selN = msList().length + 1, mode2 = S.rsc === "all" ? "all" : S.rsc === "one" ? "one" : selN > 1 ? "sel" : "one";
      if (mode2 === "sel") { var want = [S.i].concat(msList()); list = want.map(function (k) { return list.filter(function (x) { return x.idx === k; })[0]; }).filter(Boolean); }
      else if (mode2 !== "all" || list.length < 2) list = list.filter(function (x) { return x.idx === S.i; });
      if (!list.length) return;
      var m = document.getElementById("sv-rpm"); if (m) m.textContent = "Gerando relatório...";
      var slug = String(cfg.title || "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, ""), base = list.length > 1 ? "relatorio_curvas_" + (slug ? slug + "_" : "") + list.length + "_curvas" : "relatorio_curvas_" + list[0].name.replace(/\.sor$/i, "");
      loadLogo().then(function (lg) { exportCmp2(mode, lg, { list: list, base: base, msgId: "sv-rpm" }); });
    }
    function cmpText() {
      var D = cmpData(), t = "Comparação de curvas OTDR\n" + (cfg.title || "") + "\nATUAL: " + cur().name + "\nCOMPARADA: " + S.cmpName + "\n\nPos(km) | Perda atual | Perda comp. | Δ\n";
      D.rows.forEach(function (r) { t += (r.a ? r.a.pos : r.b.pos).toFixed(3) + " | " + (r.a ? f2c(r.a.perda, 2) : "—") + " | " + (r.b ? f2c(r.b.perda, 2) : "—") + " | " + sg2(r.dp, 2) + "\n"; });
      return t;
    }
    /* PDF mínimo: uma página 16:9 por slide (imagem JPEG) — formato aceito no compartilhar dos celulares */
    function makePdf(cvs) {
      var enc = new TextEncoder(), parts = [], len = 0, offs = [];
      function put(x) { var b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; }
      function obj(n, body) { offs[n] = len; put(n + " 0 obj\n"); body(); put("\nendobj\n"); }
      var n = cvs.length, pw = 960, ph = 540; /* 13,33 x 7,5 pol */
      put("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
      var kids = []; for (var i = 0; i < n; i++) kids.push((3 + i * 3) + " 0 R");
      obj(1, function () { put("<< /Type /Catalog /Pages 2 0 R >>"); });
      obj(2, function () { put("<< /Type /Pages /Count " + n + " /Kids [" + kids.join(" ") + "] >>"); });
      cvs.forEach(function (c, i) {
        var pg = 3 + i * 3, ct = pg + 1, im = pg + 2;
        var b64 = c.toDataURL("image/jpeg", 0.93).split(",")[1], bin = atob(b64), jb = new Uint8Array(bin.length);
        for (var k = 0; k < bin.length; k++) jb[k] = bin.charCodeAt(k);
        var cs = "q " + pw + " 0 0 " + ph + " 0 0 cm /Im0 Do Q";
        obj(pg, function () { put("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + pw + " " + ph + "] /Resources << /XObject << /Im0 " + im + " 0 R >> >> /Contents " + ct + " 0 R >>"); });
        obj(ct, function () { put("<< /Length " + cs.length + " >>\nstream\n" + cs + "\nendstream"); });
        obj(im, function () { put("<< /Type /XObject /Subtype /Image /Width " + c.width + " /Height " + c.height + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jb.length + " >>\nstream\n"); put(jb); put("\nendstream"); });
      });
      var nObj = 3 + n * 3, xref = len, t = "xref\n0 " + nObj + "\n0000000000 65535 f \n";
      for (var q = 1; q < nObj; q++) t += ("0000000000" + offs[q]).slice(-10) + " 00000 n \n";
      put(t + "trailer\n<< /Size " + nObj + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF");
      return new Blob(parts, { type: "application/pdf" });
    }
    var logoP = null;
    function loadLogo() { if (logoP) return logoP; var src = window.TBLOGO && window.TBLOGO.posBig; logoP = new Promise(function (ok) { if (!src) return ok(null); var im = new Image(); im.onload = function () { ok(im); }; im.onerror = function () { ok(null); }; im.src = src; }); return logoP; }
    function exportCmp(mode) {
      var msg0 = document.getElementById("sv-shm"); if (msg0) msg0.textContent = "Gerando relatório...";
      loadLogo().then(function (lg) { exportCmp2(mode, lg); });
    }
    function exportCmp2(mode, logo, spec) {
      var msg = document.getElementById(spec ? spec.msgId : "sv-shm"); function say(t) { if (msg) msg.textContent = t; }
      var cvs; try { cvs = spec ? slidesAll(spec.list, logo) : slidesCmp(logo); } catch (e) { say("Erro ao gerar slides: " + (e && e.message || e)); return; }
      var base = spec ? spec.base : "relatorio_curvas_" + cur().name.replace(/\.sor$/i, "") + "_x_" + S.cmpName.replace(/\.sor$/i, "");
      function save(bl, nome) { var a = document.createElement("a"), u = URL.createObjectURL(bl); a.href = u; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 4000); }
      if (mode === "share" || mode === "pdf") {
        var pdf; try { pdf = makePdf(cvs); } catch (e) { say("Erro ao gerar PDF: " + (e && e.message || e)); return; }
        var pf = null; try { pf = new File([pdf], base + ".pdf", { type: "application/pdf" }); } catch (e) { }
        if (mode === "share" && pf && navigator.share && navigator.canShare && navigator.canShare({ files: [pf] })) {
          navigator.share({ files: [pf], title: "Relatório de curvas OTDR — TESTAR BARRAMENTO", text: "Relatório de curvas OTDR (" + cvs.length + " página(s))" }).then(function () { say("Relatório compartilhado em PDF (" + cvs.length + " página(s))."); }).catch(function (e) { if (e && e.name !== "AbortError") { save(pdf, base + ".pdf"); say("PDF baixado (" + cvs.length + " página(s))."); } });
        } else { save(pdf, base + ".pdf"); say((mode === "share" ? "Seu navegador não compartilha arquivos daqui; o " : "") + "PDF com " + cvs.length + " página(s) 16:9 foi baixado."); }
        return;
      }
      if (mode === "pptx") {
        if (!window.PptxGenJS) { say("Biblioteca de PowerPoint não carregada."); return; }
        try {
          var pp = new window.PptxGenJS(); pp.layout = "LAYOUT_WIDE";
          cvs.forEach(function (c) { var sl = pp.addSlide(); sl.background = { color: "FFFFFF" }; sl.addImage({ data: c.toDataURL("image/png"), x: 0, y: 0, w: 13.333, h: 7.5 }); });
          pp.writeFile({ fileName: base + ".pptx" }).then(function () { say("PowerPoint gerado: " + cvs.length + " slide(s) 16:9 (13,33 × 7,5 pol)."); });
        } catch (e) { say("Erro ao gerar PowerPoint: " + (e && e.message || e)); }
        return;
      }
      var out = [], n = 0;
      cvs.forEach(function (c, i) { c.toBlob(function (bl) { out[i] = bl; if (++n === cvs.length) done(); }, "image/png"); });
      function done() {
        var nomes = out.map(function (b, i) { return base + "_slide" + (i + 1) + ".png"; }), files = [];
        try { files = out.map(function (b, i) { return new File([b], nomes[i], { type: "image/png" }); }); } catch (e) { }
        function baixar() {
          if (out.length === 1) { save(out[0], nomes[0]); say("Imagem 16:9 (1920×1080) baixada."); return; }
          if (!window.JSZip) { out.forEach(function (b, i) { save(b, nomes[i]); }); say(out.length + " imagens 16:9 baixadas."); return; }
          var z = new window.JSZip(); out.forEach(function (b, i) { z.file(nomes[i], b); });
          z.generateAsync({ type: "blob" }).then(function (zb) { save(zb, base + "_slides.zip"); say(out.length + " slides 16:9 (1920×1080) em um ZIP."); });
        }
        if (mode === "share" && navigator.share && files.length && navigator.canShare && navigator.canShare({ files: files })) {
          navigator.share({ files: files, title: "Relatório de curvas OTDR — TESTAR BARRAMENTO", text: spec ? "Relatório de curvas OTDR — TESTAR BARRAMENTO" : cmpText() }).then(function () { say("Compartilhado."); }).catch(function (e) { if (e && e.name !== "AbortError") baixar(); });
        } else baixar();
      }
    }

    function csvCmp() {
      var D = cmpData(), t = "pos_atual_km;evento_atual;perda_atual_dB;refl_atual_dB;att_atual_dB_km;pos_comp_km;evento_comp;perda_comp_dB;refl_comp_dB;att_comp_dB_km;delta_perda_dB;delta_pos_m\n";
      function c(o) { return o ? [o.pos.toFixed(4), o.tipo + " " + o.n, f2c(o.perda, 3), f2c(o.refl, 2), f2c(o.att, 4)] : ["", "", "", "", ""]; }
      D.rows.forEach(function (r) { t += c(r.a).concat(c(r.b), [r.dp == null ? "" : r.dp.toFixed(3), r.dx == null ? "" : r.dx.toFixed(1)]).join(";") + "\n"; });
      dl("comparacao_" + cur().name.replace(/\.sor$/i, "") + "_x_" + S.cmpName.replace(/\.sor$/i, "") + ".csv", t);
    }
    /* ----- desenho ----- */
    var geo = null;
    function cssv(n, d) { try { return getComputedStyle(document.documentElement).getPropertyValue(n).trim() || d; } catch (e) { return d; } }
    function yRange(P, x0, x1) {
      var tr = P.trace, i0 = Math.max(0, Math.floor(x0 / tr.dx)), i1 = Math.min(tr.n - 1, Math.ceil(x1 / tr.dx)), lo = 1e9, hi = -1e9;
      for (var i = i0; i <= i1; i++) { var v = tr.y[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      msList().forEach(function (k) { if (msList().length < 2) return; var t3 = items[k].P.trace, j0 = Math.max(0, Math.floor(x0 / t3.dx)), j1 = Math.min(t3.n - 1, Math.ceil(x1 / t3.dx)); for (var j = j0; j <= j1; j++) { var w = t3.y[j]; if (w < lo) lo = w; if (w > hi) hi = w; } });
      if (S.showCmp && S.cmpP) { var t2 = S.cmpP.trace, j0 = Math.max(0, Math.floor(x0 / t2.dx)), j1 = Math.min(t2.n - 1, Math.ceil(x1 / t2.dx)); for (var j = j0; j <= j1; j++) { var w = t2.y[j]; if (w < lo) lo = w; if (w > hi) hi = w; } }
      if (!(hi > lo)) { lo = -1; hi = 1; }
      var pd = (hi - lo) * 0.06; return { y0: lo - pd, y1: hi + pd };
    }
    function drawTrace(ctx, tr, g, x0, x1, y0, y1, col, w, dash) {
      var px0 = g.l, pw = g.w, cx = function (x) { return g.l + (x - x0) / (x1 - x0) * g.w; }, cy = function (y) { return g.t + (1 - (y - y0) / (y1 - y0)) * g.h; };
      var i0 = Math.max(0, Math.floor(x0 / tr.dx)), i1 = Math.min(tr.n - 1, Math.ceil(x1 / tr.dx));
      ctx.beginPath(); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.setLineDash(dash || []);
      var per = (i1 - i0 + 1) / pw;
      if (per <= 1.5) { for (var i = i0; i <= i1; i++) { var X = cx(i * tr.dx), Y = cy(tr.y[i]); i === i0 ? ctx.moveTo(X, Y) : ctx.lineTo(X, Y); } }
      else {
        for (var c = 0; c < pw; c++) {
          var a = i0 + Math.floor(c * per), b = Math.min(i1, i0 + Math.floor((c + 1) * per)), lo = 1e9, hi = -1e9, last = 0;
          if (a > i1) break;
          for (var k = a; k <= b; k++) { var v = tr.y[k]; if (v < lo) lo = v; if (v > hi) hi = v; }
          var X2 = px0 + c + 0.5; if (c === 0) ctx.moveTo(X2, cy(hi)); else ctx.lineTo(X2, cy(hi)); ctx.lineTo(X2, cy(lo));
        }
      }
      ctx.stroke(); ctx.setLineDash([]);
    }
    function draw() {
      var cv = document.getElementById("sv-cv"); if (!cv) return;
      var P = cur().P, A = cur().A, dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      var ctx = cv.getContext("2d"); ctx.scale(dpr, dpr);
      var tx = cssv("--tx", "#e8ecf0"), mt = cssv("--mt", "#7a8a9e"), bd = cssv("--bd", "#2a3545");
      var g = { l: 52, t: 10, w: W - 52 - 12, h: H - 10 - 28 }; geo = g;
      var v = S.view, yr = yRange(P, v.x0, v.x1); S.yr = yr;
      var cx = function (x) { return g.l + (x - v.x0) / (v.x1 - v.x0) * g.w; }, cy = function (y) { return g.t + (1 - (y - yr.y0) / (yr.y1 - yr.y0)) * g.h; };
      ctx.font = "10px Inter,system-ui,sans-serif"; ctx.fillStyle = mt; ctx.strokeStyle = bd; ctx.lineWidth = 1;
      var tX = ticks(v.x0, v.x1, Math.max(3, Math.floor(g.w / 90))), tY = ticks(yr.y0, yr.y1, 6);
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      tX.v.forEach(function (x) { var X = Math.round(cx(x)) + 0.5; ctx.beginPath(); ctx.moveTo(X, g.t); ctx.lineTo(X, g.t + g.h); ctx.globalAlpha = 0.35; ctx.stroke(); ctx.globalAlpha = 1; ctx.fillText(+x.toFixed(4) + "", X, g.t + g.h + 6); });
      ctx.textAlign = "right"; ctx.textBaseline = "middle";
      tY.v.forEach(function (y) { var Y = Math.round(cy(y)) + 0.5; ctx.beginPath(); ctx.moveTo(g.l, Y); ctx.lineTo(g.l + g.w, Y); ctx.globalAlpha = 0.35; ctx.stroke(); ctx.globalAlpha = 1; ctx.fillText(+y.toFixed(3) + "", g.l - 6, Y); });
      ctx.textAlign = "left"; ctx.fillText("dB", 6, g.t + 4); ctx.textAlign = "right"; ctx.textBaseline = "bottom"; ctx.fillText("km", W - 6, H - 2);
      ctx.save(); ctx.beginPath(); ctx.rect(g.l, g.t, g.w, g.h); ctx.clip();
      /* trechos com problema */
      A.secoes.forEach(function (s) { if (s.sev === "ok") return; ctx.fillStyle = COR[s.sev] + "22"; ctx.fillRect(cx(s.x0), g.t, cx(s.x1) - cx(s.x0), g.h); });
      if (msList().length > 1) msList().slice().reverse().forEach(function (k) { drawTrace(ctx, items[k].P.trace, g, v.x0, v.x1, yr.y0, yr.y1, msCol(k), 1.8); });
      if (S.showCmp && S.cmpP) drawTrace(ctx, S.cmpP.trace, g, v.x0, v.x1, yr.y0, yr.y1, "#3B82F6", 2.4);
      drawTrace(ctx, P.trace, g, v.x0, v.x1, yr.y0, yr.y1, "#22A861", 2.4);
      /* eventos */
      ctx.font = "bold 10px Inter,system-ui,sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "top";
      P.events.forEach(function (e, k) {
        var X = cx(e.dist); if (X < g.l - 2 || X > g.l + g.w + 2) return;
        var c = COR[A.evSev[k] || "ok"], sel = S.selEv === k;
        ctx.strokeStyle = c; ctx.lineWidth = sel ? 2 : 1; ctx.globalAlpha = sel ? 1 : 0.7; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(X, g.t); ctx.lineTo(X, g.t + g.h); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        ctx.fillStyle = c; ctx.fillRect(X - 8, g.t, 16, 13); ctx.fillStyle = "#fff"; ctx.fillText(String(e.n), X, g.t + 2);
      });
      /* cursores */
      [["a", S.ca, "#f97316"], ["b", S.cb, "#db2777"]].forEach(function (c) {
        if (c[1] == null) return; var X = cx(c[1]); ctx.strokeStyle = c[2]; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X, g.t); ctx.lineTo(X, g.t + g.h); ctx.stroke();
        ctx.fillStyle = c[2]; ctx.fillRect(X - 7, g.t + g.h - 14, 14, 14); ctx.fillStyle = "#fff"; ctx.fillText(c[0].toUpperCase(), X, g.t + g.h - 12);
      });
      if (S.hover != null) { var HX = cx(S.hover); ctx.strokeStyle = tx; ctx.globalAlpha = 0.4; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(HX, g.t); ctx.lineTo(HX, g.t + g.h); ctx.stroke(); ctx.globalAlpha = 1; }
      ctx.restore();
      readout();
    }
    function yAt(P, x) { var tr = P.trace, i = Math.max(0, Math.min(tr.n - 1, Math.round(x / tr.dx))); return tr.y[i]; }
    function readout() {
      var ro = document.getElementById("sv-ro"); if (!ro) return; var P = cur().P, C = S.showCmp ? S.cmpP : null, h = "";
      function sg(v) { return (v > 0 ? "+" : "") + v.toFixed(2); }
      function pt(lbl, x, col) {
        var y1 = yAt(P, x), t = '<span' + (col ? ' style="color:' + col + '"' : "") + ">" + lbl + x.toFixed(3) + " km · " + (C ? "atual " : "") + y1.toFixed(2) + " dB";
        if (C) { var y2 = yAt(C, x); t += ' · <span style="color:#3B82F6">comparada ' + y2.toFixed(2) + " dB</span> · Δ " + sg(y1 - y2) + " dB"; }
        return t + "</span>";
      }
      if (S.hover != null) h += pt("Cursor: ", S.hover);
      if (msList().length > 1 && (S.hover != null || S.ca != null)) { var xx = S.hover != null ? S.hover : S.ca; msList().forEach(function (k) { h += '<span style="color:' + msCol(k) + '">' + esc(items[k].name) + ": " + yAt(items[k].P, xx).toFixed(2) + " dB</span>"; }); }
      if (S.ca != null) h += pt("A: ", S.ca, "#f97316");
      if (S.cb != null) h += pt("B: ", S.cb, "#db2777");
      if (S.ca != null && S.cb != null) {
        var d = Math.abs(S.cb - S.ca), sgn = S.cb < S.ca ? -1 : 1, L = sgn * (yAt(P, S.ca) - yAt(P, S.cb));
        h += "<span><b>A↔B: " + d.toFixed(3) + " km · perda " + (C ? "atual " : "") + L.toFixed(2) + " dB" + (d > 0 ? " · " + (L / d).toFixed(3) + " dB/km" : "") + "</b></span>";
        if (C) { var L2 = sgn * (yAt(C, S.ca) - yAt(C, S.cb)); h += '<span style="color:#3B82F6"><b>comparada ' + L2.toFixed(2) + " dB" + (d > 0 ? " · " + (L2 / d).toFixed(3) + " dB/km" : "") + "</b></span><span><b>Δ perda (atual − comparada): " + sg(L - L2) + " dB" + (d > 0 ? " · " + sg((L - L2) / d) + " dB/km" : "") + "</b></span>"; }
      }
      ro.innerHTML = h;
    }
    function zoom(f, c) {
      var v = S.view, tr = cur().P.trace, L = tr.n * tr.dx; if (c == null) c = (v.x0 + v.x1) / 2;
      var w = Math.max(tr.dx * 20, (v.x1 - v.x0) * f); w = Math.min(w, L);
      var r = (c - v.x0) / (v.x1 - v.x0), x0 = c - r * w, x1 = x0 + w;
      if (x0 < 0) { x1 -= x0; x0 = 0; } if (x1 > L) { x0 -= x1 - L; x1 = L; } S.view = { x0: Math.max(0, x0), x1: Math.min(L, x1) }; draw();
    }
    function goEv(k) {
      var e = cur().P.events[k]; if (!e) return; var tr = cur().P.trace, L = tr.n * tr.dx, w = Math.min(L, Math.max(0.6, L * 0.06));
      var x0 = Math.max(0, e.dist - w / 2), x1 = Math.min(L, x0 + w); S.view = { x0: Math.max(0, x1 - w), x1: x1 }; S.selEv = k; draw();
      var cv = document.getElementById("sv-cv"); if (cv) cv.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    function xFrom(ev) { var cv = document.getElementById("sv-cv"), r = cv.getBoundingClientRect(), px = ev.clientX - r.left; return S.view.x0 + (px - geo.l) / geo.w * (S.view.x1 - S.view.x0); }

    function bind() {
      function $(id) { return document.getElementById(id); }
      $("sv-x").onclick = close;
      bindGuia();
      var ad = $("sv-add"); if (ad) ad.onchange = function () { addFiles(ad.files); };
      Array.prototype.forEach.call(root.querySelectorAll("[data-rm]"), function (b) { b.onclick = function () { var k = +b.getAttribute("data-rm"); items.splice(k, 1); var nm = {}; Object.keys(S.ms).forEach(function (q) { q = +q; if (q < k) nm[q] = S.ms[q]; else if (q > k) nm[q - 1] = S.ms[q]; }); S.ms = nm; S.i = Math.max(0, Math.min(S.i, items.length - 1)); applySel(); S.msg = ""; fit(); render(); }; });
      Array.prototype.forEach.call(root.querySelectorAll("[data-tab]"), function (b) { b.onclick = function () { var prev = S.i; S.i = +b.getAttribute("data-tab"); if (S.ms[S.i]) { delete S.ms[S.i]; S.ms[prev] = true; } applySel(); fit(); render(); }; });
      Array.prototype.forEach.call(root.querySelectorAll("[data-ev]"), function (r) { r.onclick = function () { goEv(+r.getAttribute("data-ev")); }; });
      Array.prototype.forEach.call(root.querySelectorAll("[data-goev]"), function (r) { r.style.cursor = "pointer"; r.onclick = function () { goEv(+r.getAttribute("data-goev")); }; });
      if (!cur().P.ok) return;
      $("sv-zi").onclick = function () { zoom(0.5); }; $("sv-zo").onclick = function () { zoom(2); };
      $("sv-zr").onclick = function () { fit(); draw(); }; $("sv-zf").onclick = function () { fit(true); draw(); }; $("sv-ccl").onclick = function () { S.ca = S.cb = null; S.next = "a"; draw(); };
      $("sv-png").onclick = function () { var cv = $("sv-cv"), a = document.createElement("a"); a.href = cv.toDataURL("image/png"); a.download = cur().name.replace(/\.sor$/i, "") + "_curva.png"; a.click(); };
      $("sv-csvt").onclick = function () { var P = cur().P, tr = P.trace, t = "km;dB\n"; for (var i = 0; i < tr.n; i++) t += (i * tr.dx).toFixed(5) + ";" + tr.y[i].toFixed(3) + "\n"; dl(cur().name.replace(/\.sor$/i, "") + "_curva.csv", t); };
      $("sv-csve").onclick = function () { var P = cur().P, t = "n;tipo;posicao_km;perda_dB;reflectancia_dB;inclinacao_dB_km;comentario\n"; P.events.forEach(function (e) { t += [e.n, e.tipo, e.dist.toFixed(4), e.perda.toFixed(3), e.refl.toFixed(3), e.inclinacao.toFixed(3), (e.comentario || "").replace(/;/g, ",")].join(";") + "\n"; }); dl(cur().name.replace(/\.sor$/i, "") + "_eventos.csv", t); };
      var sel = $("sv-cmp");
      if (sel) sel.onchange = function () {
        var k = sel.value; if (k !== "") S.ms = {}; if (k === "") { S.cmpP = null; S.cmpRes = null; S.cmpSel = null; S.cmpMsg = ""; render(); return; }
        if (k.indexOf("i:") === 0) {
          var o = items[+k.slice(2)]; S.cmpSel = k; S.cmpP = o.P; S.cmpA = o.A || analyze(o.P, {}); S.cmpName = o.name; S.cmpRes = compare(cur().P, o.P, { neutral: true });
          S.cmpMsg = cur().name + " (linha verde) × " + o.name + " (linha azul). Passe o mouse ou use os cursores A/B para ler as duas curvas no mesmo ponto."; render(); return;
        }
        S.cmpSel = k; S.cmpMsg = "Carregando curva anterior..."; render();
        cfg.others[+k.slice(2)].load().then(function (list) {
          var cands = (list || []).map(function (x) { return { name: x.name, P: parse(x.buf) }; }).filter(function (x) { return x.P.ok; });
          if (!cands.length) { S.cmpP = null; S.cmpRes = null; S.cmpMsg = "Esse teste não tem curva .SOR legível."; render(); return; }
          var pick = cands.filter(function (x) { return x.name === cur().name; })[0] || cands[Math.min(S.i, cands.length - 1)];
          S.cmpP = pick.P; S.cmpA = analyze(pick.P, {}); S.cmpName = pick.name; S.cmpRes = compare(cur().P, pick.P); S.cmpMsg = "Comparando com " + pick.name + " (linha azul). Passe o mouse ou use os cursores A/B para ler as duas curvas no mesmo ponto."; render();
        }).catch(function (e) { S.cmpP = null; S.cmpRes = null; S.cmpMsg = "Erro ao carregar: " + (e && e.message || e); render(); });
      };
      var rs = $("sv-rsc"); if (rs) rs.onchange = function () { S.rsc = rs.value; };
      Array.prototype.forEach.call(root.querySelectorAll("[data-ms]"), function (c) { c.onchange = function () { var k = +c.getAttribute("data-ms"); if (c.checked) S.ms[k] = true; else delete S.ms[k]; if (S.rsc === "one") S.rsc = ""; applySel(); render(); }; });
      var ma = $("sv-msa"); if (ma) ma.onclick = function () { items.forEach(function (q, k) { if (k !== S.i && q.P.ok) S.ms[k] = true; }); applySel(); render(); };
      var mn = $("sv-msn"); if (mn) mn.onclick = function () { S.ms = {}; applySel(); render(); };
      Array.prototype.forEach.call(root.querySelectorAll("[data-mswl]"), function (b) { b.onclick = function () { var w = +b.getAttribute("data-mswl"); S.ms = {}; if (wlOf(cur()) !== w) { for (var q0 = 0; q0 < items.length; q0++) if (wlOf(items[q0]) === w) { S.i = q0; break; } fit(); } items.forEach(function (q, k) { if (k !== S.i && wlOf(q) === w) S.ms[k] = true; }); applySel(); render(); }; });
      Array.prototype.forEach.call(root.querySelectorAll("[data-gotab]"), function (r) { r.onclick = function () { var k = +r.getAttribute("data-gotab"), prev = S.i; S.i = k; delete S.ms[k]; S.ms[prev] = true; applySel(); fit(); render(); }; });
      var r1 = $("sv-rsh"); if (r1) r1.onclick = function () { exportRep("share"); };
      var r2 = $("sv-rpp"); if (r2) r2.onclick = function () { exportRep("pptx"); };
      var r3 = $("sv-rpd"); if (r3) r3.onclick = function () { exportRep("pdf"); };
      var r4 = $("sv-rpn"); if (r4) r4.onclick = function () { exportRep("png"); };
      var b1 = $("sv-shc"); if (b1) b1.onclick = function () { exportCmp("share"); };
      var b2 = $("sv-pngc"); if (b2) b2.onclick = function () { exportCmp("png"); }; var b4 = $("sv-pptc"); if (b4) b4.onclick = function () { exportCmp("pptx"); }; var b5 = $("sv-pdfc"); if (b5) b5.onclick = function () { exportCmp("pdf"); };
      var b3 = $("sv-csvc"); if (b3) b3.onclick = csvCmp;
      var ct = $("sv-cmpt"); if (ct) ct.onclick = function () { S.showCmp = !S.showCmp; render(); };
      var cv = $("sv-cv"), moved = 0;
      cv.onwheel = function (e) { e.preventDefault(); zoom(e.deltaY > 0 ? 1.25 : 0.8, xFrom(e)); };
      cv.onmousemove = function (e) {
        if (S.drag) {
          var dx = (e.clientX - S.drag.px) / geo.w * (S.drag.v.x1 - S.drag.v.x0), L = cur().P.trace.n * cur().P.trace.dx, w = S.drag.v.x1 - S.drag.v.x0, x0 = S.drag.v.x0 - dx;
          x0 = Math.max(0, Math.min(L - w, x0)); S.view = { x0: x0, x1: x0 + w }; moved = Math.max(moved, Math.abs(e.clientX - S.drag.px)); draw(); return;
        }
        S.hover = xFrom(e); draw();
      };
      cv.onmouseleave = function () { S.hover = null; S.drag = null; draw(); };
      cv.onmousedown = function (e) { S.drag = { px: e.clientX, v: { x0: S.view.x0, x1: S.view.x1 } }; moved = 0; };
      cv.onmouseup = function (e) {
        var was = S.drag; S.drag = null; if (!was || moved > 4) return;
        var x = Math.max(0, xFrom(e)); if (S.next === "a") { S.ca = x; S.next = "b"; } else { S.cb = x; S.next = "a"; } draw();
      };
      cv.ondblclick = function () { fit(); draw(); };
      /* toque: arrastar com um dedo, pinça com dois */
      var tch = null;
      cv.ontouchstart = function (e) {
        if (e.touches.length === 2) tch = { d: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), v: { x0: S.view.x0, x1: S.view.x1 } };
        else tch = { px: e.touches[0].clientX, v: { x0: S.view.x0, x1: S.view.x1 }, t: Date.now(), m: 0, cx: e.touches[0].clientX };
      };
      cv.ontouchmove = function (e) {
        if (!tch) return; e.preventDefault(); var L = cur().P.trace.n * cur().P.trace.dx;
        if (e.touches.length === 2 && tch.d) {
          var d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), f = tch.d / d, c = (tch.v.x0 + tch.v.x1) / 2, w = Math.min(L, Math.max(cur().P.trace.dx * 20, (tch.v.x1 - tch.v.x0) * f)), x0 = Math.max(0, Math.min(L - w, c - w / 2));
          S.view = { x0: x0, x1: x0 + w }; draw();
        } else if (tch.px != null) {
          var dx = (e.touches[0].clientX - tch.px) / geo.w * (tch.v.x1 - tch.v.x0), w2 = tch.v.x1 - tch.v.x0, x02 = Math.max(0, Math.min(L - w2, tch.v.x0 - dx)); tch.m = Math.max(tch.m, Math.abs(e.touches[0].clientX - tch.px)); S.view = { x0: x02, x1: x02 + w2 }; draw();
        }
      };
      cv.ontouchend = function (e) {
        if (tch && tch.px != null && tch.m < 6) { var x = Math.max(0, xFrom({ clientX: tch.cx })); if (S.next === "a") { S.ca = x; S.next = "b"; } else { S.cb = x; S.next = "a"; } draw(); }
        tch = null;
      };
    }
    window.addEventListener("resize", function () { if (root.isConnected) draw(); });
    fit(); render();
    return { close: close };
  }

  window.TBSOR = { parse: parse, analyze: analyze, compare: compare, bidir: bidir, open: open, LIM: LIM };
})();

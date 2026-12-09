/* TESTAR BARRAMENTO — Base de cadastro (ADMIN)
   Reúne edição e exclusão de barramentos e trechos, com justificativa obrigatória,
   lista de excluídos (com restaurar) e possíveis duplicidades por erro de digitação.
   Exclusão = linha marcadora em tb_trechos (sentido 'EXCLUIDO'):
     ponta_a = 'BARRAMENTO' | 'TRECHO', ponta_b = lote (ms), estacao_b = motivo,
     estacao_a = JSON {v,tipo,motivo,just,correto,por,em,lote,rows:[linhas apagadas]}.
   O marcador esconde o trecho da lista interna; as linhas do banco são apagadas e guardadas no JSON (restauráveis).
   Depende de window.TBAPP (exposto pelo app): {OA, DT, tomb, adm, In, tbReq, tbAdmReq, reload, edit, msg}. */
(function () {
  var U = function (x) { return String(x || "").trim().toUpperCase().replace(/\s+/g, " "); };
  var N = function (x) { return String(x || "").toUpperCase().replace(/[\s_\-.]/g, ""); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var MOT = {
    BARRAMENTO: [["dup", "Cadastro em duplicidade (erro de digitação)"], ["des", "Barramento desativado"], ["out", "Outro motivo"]],
    TRECHO: [["dup", "Trecho em duplicidade"], ["des", "Trecho desativado"], ["inc", "Cadastro incorreto"], ["out", "Outro motivo"]]
  };
  var S = { tab: "base", q: "", open: {}, lim: 60, busy: false, msg: "" }, root = null;
  function A() { return window.TBAPP || {}; }
  function css() {
    if (document.getElementById("tbb-css")) return;
    var s = document.createElement("style"); s.id = "tbb-css";
    s.textContent = ".tbb{position:fixed;inset:0;z-index:120;background:var(--bg);overflow-y:auto;font-family:Inter,system-ui,sans-serif;color:var(--tx)}" +
      ".tbb-in{max-width:1100px;margin:0 auto;padding:16px 16px 60px}.tbb-h{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px}" +
      ".tbb-h h2{margin:0;font-size:18px;font-weight:700}.tbb-h small{color:var(--mt);font-size:12px}.tbb-h .sp{flex:1}" +
      ".tbb-b{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border:1px solid var(--bd);border-radius:8px;background:var(--sf);color:var(--tx);font:600 12px Inter,system-ui,sans-serif;cursor:pointer;white-space:nowrap}" +
      ".tbb-b:hover{background:var(--hv)}.tbb-b.red{color:#dc2626;border-color:#dc262688}.tbb-b.red:hover{background:#dc262612}.tbb-b.blue{color:#0ea5e9;border-color:#0ea5e988}.tbb-b.on{background:var(--sf2);border-color:var(--ac);color:var(--tx);box-shadow:inset 0 -2px 0 #FFD919}" +
      ".tbb-b:disabled{opacity:.5;cursor:wait}.tbb-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}" +
      ".tbb-q{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--bd);border-radius:8px;background:var(--sf);color:var(--tx);font-size:14px;margin-bottom:10px}" +
      ".tbb-c{background:var(--sf);border:1px solid var(--bd);border-radius:10px;margin-bottom:8px}.tbb-r{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px}" +
      ".tbb-r b{font-size:14px}.tbb-r .sp{flex:1}.tbb-chip{display:inline-block;padding:1px 8px;border-radius:999px;font-size:10px;font-weight:700;border:1px solid var(--bd);color:var(--mt)}" +
      ".tbb-t{width:100%;border-collapse:collapse;font-size:12px}.tbb-t td,.tbb-t th{padding:7px 10px;border-top:1px solid var(--bd);text-align:left;vertical-align:middle}.tbb-t th{font-size:10px;color:var(--mt);text-transform:uppercase;letter-spacing:.04em}" +
      ".tbb-t td.ac{text-align:right;white-space:nowrap}.tbb-note{font-size:12px;color:var(--mt);margin:6px 0 12px}.tbb-msg{padding:10px 12px;border-radius:8px;margin-bottom:10px;font-size:13px;font-weight:600}" +
      ".tbb-dlg{position:fixed;inset:0;z-index:125;background:rgba(0,0,0,.55);display:flex;align-items:flex-start;justify-content:center;overflow-y:auto;padding:24px 12px}" +
      ".tbb-dlg>div{background:var(--sf);color:var(--tx);border:1px solid var(--bd);border-radius:12px;max-width:560px;width:100%;padding:18px;box-shadow:0 20px 50px rgba(0,0,0,.35)}" +
      ".tbb-dlg h3{margin:0 0 4px;font-size:16px;color:#dc2626}.tbb-dlg label.rd{display:flex;gap:8px;align-items:center;padding:8px 10px;border:1px solid var(--bd);border-radius:8px;margin-bottom:6px;cursor:pointer;font-size:13px}" +
      ".tbb-dlg label.rd input{-webkit-appearance:auto;appearance:auto;margin:0}.tbb-dlg textarea,.tbb-dlg input[type=text]{width:100%;box-sizing:border-box;padding:9px 10px;border:1px solid var(--bd);border-radius:8px;background:var(--sf2);color:var(--tx);font:14px Inter,system-ui,sans-serif}" +
      ".tbb-dlg textarea{min-height:84px;resize:vertical}.tbb-lb{font-size:10px;font-weight:700;color:var(--mt);text-transform:uppercase;letter-spacing:.06em;margin:12px 0 6px}" +
      "@media(max-width:640px){.tbb-in{padding:12px 10px 60px}.tbb-t th:nth-child(2),.tbb-t td:nth-child(2),.tbb-t th:nth-child(3),.tbb-t td:nth-child(3){display:none}}";
    document.head.appendChild(s);
  }

  /* ---------- dados ---------- */
  function groups() {
    var a = A(), by = {}, dtSet = {};
    (a.DT || []).forEach(function (h) { dtSet[U(h[0]) + "|" + U(h[1])] = 1; });
    (a.OA || []).forEach(function (h) { (by[h[0]] = by[h[0]] || []).push(h); });
    return Object.keys(by).sort().map(function (b) {
      var ts = by[b].map(function (h) { return { h: h, dt: !!dtSet[U(h[0]) + "|" + U(h[1])], db: !!(a.dbSet && a.dbSet[U(h[0]) + "|" + U(h[1])]) }; });
      return { b: b, ts: ts };
    });
  }
  function dups(G) {
    var keys = {}, byB = {}; G.forEach(function (g) { byB[g.b] = g; var n = N(g.b), ks = {}; ks[n] = 1; for (var k = 0; k < n.length; k++) ks[n.slice(0, k) + n.slice(k + 1)] = 1; Object.keys(ks).forEach(function (k) { (keys[k] = keys[k] || {})[g.b] = 1; }); });
    var eq = function (g) { var s = {}; g.ts.forEach(function (t) { (t.h[3] || []).concat(t.h[4] || []).forEach(function (e) { s[U(e[0]) + ">" + U(e[1])] = 1; }); }); return s; };
    var adj = function (a, b) { var m = /^(.*?)(\d+)$/.exec(N(a)), n = /^(.*?)(\d+)$/.exec(N(b)); return m && n && m[1] === n[1] && Math.abs(+m[2] - +n[2]) === 1; };
    var seen = {}, out = [];
    Object.keys(keys).forEach(function (k) {
      var L = Object.keys(keys[k]); if (L.length < 2) return;
      for (var x = 0; x < L.length; x++) for (var y = x + 1; y < L.length; y++) {
        var a = L[x], b = L[y], id = [a, b].sort().join("|"); if (seen[id]) continue; seen[id] = 1;
        var same = N(a) === N(b); if (!same && adj(a, b)) continue;
        var A1 = eq(byB[a]), B1 = eq(byB[b]), sh = Object.keys(A1).filter(function (q) { return B1[q]; }).length;
        if (same || sh > 0) out.push({ a: a, b: b, sh: sh, same: same });
      }
    });
    return out.sort(function (p, q) { return (q.same - p.same) || (q.sh - p.sh); });
  }
  function tombs() {
    return (A().tomb || []).map(function (r) {
      var j = {}; try { j = JSON.parse(r.estacao_a || "{}"); } catch (e) { j = { just: r.estacao_a }; }
      return { r: r, j: j, tipo: r.ponta_a === "BARRAMENTO" ? "BARRAMENTO" : "TRECHO", lote: r.ponta_b || String(r.id) };
    }).sort(function (a, b) { return String(b.r.created_at || "").localeCompare(String(a.r.created_at || "")) || (+b.lote - +a.lote); });
  }

  /* ---------- exclusão / restauração ---------- */
  async function excluir(bar, nomes, tipo, mot, just, correto) {
    var a = A(), adm = a.adm || {};
    var rows = await a.tbReq("tb_trechos?select=*&barramento=eq." + encodeURIComponent(bar) + "&order=id&limit=1000");
    var real = rows.filter(function (r) { return U(r.sentido) !== "EXCLUIDO"; }), G = {};
    real.forEach(function (r) { var K = r.estacao_a && r.estacao_b ? U(r.barramento) + "#" + [U(r.estacao_a), U(r.estacao_b)].sort().join("#") : U(r.barramento) + "#D#" + U(r.descricao || r.barramento); (G[K] = G[K] || []).push(r); });
    var byName = {}; Object.keys(G).forEach(function (K) { var nm = a.In(G[K])[0][1]; byName[nm] = (byName[nm] || []).concat(G[K]); });
    var all = nomes || (a.OA || []).filter(function (h) { return h[0] === bar; }).map(function (h) { return h[1]; });
    if (!nomes) Object.keys(byName).forEach(function (nm) { if (all.indexOf(nm) < 0) all.push(nm); });
    var lote = String(Date.now()), em = new Date().toISOString(), nApag = 0;
    for (var i = 0; i < all.length; i++) {
      var nm = all[i], g = byName[nm] || [];
      var keep = g.map(function (r) { var o = {}; ["barramento", "descricao", "sentido", "ponta_a", "ponta_b", "at_referencia", "estacao_a", "estacao_b", "distancia"].forEach(function (k) { o[k] = r[k]; }); return o; });
      var info = { v: 1, tipo: tipo, motivo: mot, just: just, correto: correto || "", por: adm.email || "", em: em, lote: lote, n: all.length, rows: keep };
      var x = await a.tbAdmReq("/rest/v1/tb_trechos?on_conflict=barramento,descricao,sentido,ponta_a,ponta_b", { method: "POST", body: JSON.stringify({ barramento: bar, descricao: nm, sentido: "EXCLUIDO", ponta_a: tipo, ponta_b: lote, at_referencia: 0, estacao_a: JSON.stringify(info), estacao_b: mot, distancia: 0 }), headers: { Prefer: "resolution=merge-duplicates,return=representation" } });
      if (!x || !x.length) throw new Error("Não foi possível registrar a exclusão de " + nm + ".");
      for (var k = 0; k < g.length; k++) {
        var d = await a.tbAdmReq("/rest/v1/tb_trechos?id=eq." + g[k].id, { method: "DELETE", headers: { Prefer: "return=representation" } });
        if (!d || !d.length) throw new Error("Sem permissão para apagar linhas (confira o bloco 6 do schema.sql e o login de ADMIN).");
        nApag++;
      }
    }
    await a.reload();
    return { n: all.length, apag: nApag };
  }
  async function restaurar(list) {
    var a = A(), nR = 0;
    for (var i = 0; i < list.length; i++) {
      var t = list[i], rows = (t.j && t.j.rows) || [];
      if (rows.length) await a.tbAdmReq("/rest/v1/tb_trechos?on_conflict=barramento,descricao,sentido,ponta_a,ponta_b", { method: "POST", body: JSON.stringify(rows), headers: { Prefer: "resolution=merge-duplicates,return=minimal" } });
      nR += rows.length;
      var d = await a.tbAdmReq("/rest/v1/tb_trechos?id=eq." + t.r.id, { method: "DELETE", headers: { Prefer: "return=representation" } });
      if (!d || !d.length) throw new Error("Sem permissão para remover o registro de exclusão.");
    }
    await a.reload();
    return nR;
  }

  /* ---------- diálogo de justificativa ---------- */
  function ask(o) {
    css();
    var tipo = o.tipo, mot = MOT[tipo], dlg = document.createElement("div"); dlg.className = "tbb-dlg";
    var sug = o.sug || [];
    dlg.innerHTML = '<div role="dialog" aria-modal="true"><h3>🗑 Excluir ' + (tipo === "BARRAMENTO" ? "barramento" : "trecho") + "</h3>" +
      '<div style="font-size:15px;font-weight:700;margin-bottom:4px">' + esc(o.titulo) + "</div>" +
      '<div class="tbb-note" style="margin:0 0 4px">' + esc(o.resumo) + " Os testes já registrados continuam no Histórico. A exclusão fica registrada e pode ser desfeita em <b>Base cadastro → Excluídos</b>.</div>" +
      '<div class="tbb-lb">Motivo da exclusão</div>' + mot.map(function (m, i) { return '<label class="rd"><input type="radio" name="tbb-m" value="' + m[0] + '"' + (o.mot === m[0] ? " checked" : "") + ">" + esc(m[1]) + "</label>"; }).join("") +
      (tipo === "BARRAMENTO" ? '<div id="tbb-cw" style="display:none"><div class="tbb-lb">Barramento correto (o que fica no cadastro)</div><input type="text" id="tbb-co" list="tbb-dl" autocomplete="off" placeholder="Ex.: RJBE-0786" value="' + esc(o.correto || "") + '"><datalist id="tbb-dl">' + sug.map(function (s) { return '<option value="' + esc(s) + '">'; }).join("") + "</datalist></div>" : "") +
      '<div class="tbb-lb">Justificativa (obrigatória)</div><textarea id="tbb-j" maxlength="500" placeholder="Explique o motivo: ex. barramento cadastrado com dígito trocado; o correto é ... / desativado conforme ..."></textarea>' +
      '<div class="tbb-note" id="tbb-v" style="margin:6px 0 0"></div>' +
      '<div style="display:flex;gap:8px;margin-top:14px"><button class="tbb-b red" id="tbb-ok" style="flex:1;justify-content:center;padding:10px;background:#dc2626;color:#fff;border-color:#dc2626" disabled>Excluir definitivamente</button><button class="tbb-b" id="tbb-cn" style="padding:10px 16px">Cancelar</button></div></div>';
    document.body.appendChild(dlg);
    var q = function (s) { return dlg.querySelector(s); }, ok = q("#tbb-ok"), j = q("#tbb-j");
    function val() {
      var m = (dlg.querySelector('input[name="tbb-m"]:checked') || {}).value, t = j.value.trim(), cw = q("#tbb-cw");
      if (cw) cw.style.display = m === "dup" ? "" : "none";
      var miss = !m ? "Escolha o motivo." : t.length < 10 ? "Escreva a justificativa (mínimo 10 caracteres)." : (m === "dup" && q("#tbb-co") && U(q("#tbb-co").value) === U(o.bar)) ? "O barramento correto não pode ser o mesmo que está sendo excluído." : "";
      q("#tbb-v").textContent = miss; ok.disabled = !!miss || S.busy; return !miss;
    }
    dlg.addEventListener("input", val); dlg.addEventListener("change", val); val();
    q("#tbb-cn").onclick = function () { dlg.remove(); };
    dlg.addEventListener("click", function (e) { if (e.target === dlg && !S.busy) dlg.remove(); });
    ok.onclick = function () {
      if (!val()) return;
      var m = dlg.querySelector('input[name="tbb-m"]:checked').value, ml = mot.filter(function (x) { return x[0] === m; })[0][1], co = q("#tbb-co") ? q("#tbb-co").value.trim() : "";
      S.busy = true; ok.disabled = true; ok.textContent = "Excluindo…";
      excluir(o.bar, o.nomes, tipo, ml, j.value.trim(), m === "dup" ? co : "").then(function (r) {
        dlg.remove(); S.busy = false;
        var t = "✓ " + (tipo === "BARRAMENTO" ? "Barramento " + o.bar + " excluído (" + r.n + " trecho(s))" : "Trecho excluído: " + o.titulo) + ". Motivo: " + ml + ".";
        S.msg = t; if (A().msg) A().msg(t); render();
      }).catch(function (e) { S.busy = false; ok.textContent = "Excluir definitivamente"; q("#tbb-v").textContent = "Erro: " + (e && e.message || e); val(); });
    };
    setTimeout(function () { (dlg.querySelector('input[name="tbb-m"]') || j).focus(); }, 30);
  }
  function similares(bar) { var n = N(bar); return groups().map(function (g) { return g.b; }).filter(function (b) { if (b === bar) return false; var m = N(b); if (Math.abs(m.length - n.length) > 1) return false; var d = 0, i = 0, k = 0; while (i < n.length && k < m.length) { if (n[i] === m[k]) { i++; k++; continue; } d++; if (d > 2) return false; if (n.length > m.length) i++; else if (m.length > n.length) k++; else { i++; k++; } } return d + (n.length - i) + (m.length - k) <= 2; }).slice(0, 12); }
  function askBar(bar, mot, correto) {
    var g = groups().filter(function (x) { return x.b === bar; })[0], ts = g ? g.ts : [];
    ask({ tipo: "BARRAMENTO", bar: bar, nomes: null, titulo: bar, mot: mot, correto: correto, sug: similares(bar), resumo: ts.length + " trecho(s) serão removidos da base para todos os usuários." });
  }
  function askTrecho(bar, nome) {
    ask({ tipo: "TRECHO", bar: bar, nomes: [nome], titulo: nome.indexOf(bar) === 0 ? nome : bar + " · " + nome, resumo: "Este trecho será removido da base para todos os usuários." });
  }

  /* ---------- painel ---------- */
  function render() {
    if (!root) return;
    var a = A(); if (!a.adm) { close(); return; }
    var G = groups(), D = dups(G), T = tombs(), lotes = {};
    T.forEach(function (t) { var k = t.tipo + "|" + t.r.barramento + "|" + t.lote; (lotes[k] = lotes[k] || []).push(t); });
    var nT = G.reduce(function (s, g) { return s + g.ts.length; }, 0), h = "";
    h += '<div class="tbb-in"><div class="tbb-h"><div><h2>Base de cadastro <span class="tbb-chip" style="color:#dc2626;border-color:#dc262688">ADMIN</span></h2><small>' + G.length + " barramentos · " + nT + " trechos · edição e exclusão com justificativa</small></div><span class=\"sp\"></span><button class=\"tbb-b\" id=\"tbb-x\">✕ Fechar</button></div>";
    if (S.msg) h += '<div class="tbb-msg" style="background:#16a34a18;color:#15803d;border:1px solid #16a34a55">' + esc(S.msg) + "</div>";
    h += '<div class="tbb-tabs">' + [["base", "Barramentos e trechos"], ["dup", "Possíveis duplicidades (" + D.length + ")"], ["exc", "Excluídos (" + Object.keys(lotes).length + ")"]].map(function (t) { return '<button class="tbb-b' + (S.tab === t[0] ? " on" : "") + '" data-tab="' + t[0] + '">' + t[1] + "</button>"; }).join("") + "</div>";
    if (S.tab === "base") {
      var q = U(S.q), F = q ? G.filter(function (g) { return U(g.b).indexOf(q) >= 0 || g.ts.some(function (t) { return U(t.h[1]).indexOf(q) >= 0; }); }) : G;
      h += '<input class="tbb-q" id="tbb-q" type="search" placeholder="Buscar barramento ou trecho…" value="' + esc(S.q) + '" autocomplete="off">';
      h += '<div class="tbb-note">' + (q ? F.length + " barramento(s) encontrado(s). " : "") + "Clique no barramento para ver os trechos. Excluir pede motivo e justificativa.</div>";
      F.slice(0, S.lim).forEach(function (g) {
        var op = !!S.open[g.b] || (q && F.length <= 3), nDt = g.ts.filter(function (t) { return t.dt; }).length, nDb = g.ts.filter(function (t) { return t.db; }).length;
        h += '<div class="tbb-c"><div class="tbb-r"><button class="tbb-b" data-tg="' + esc(g.b) + '" style="padding:4px 8px">' + (op ? "▾" : "▸") + "</button><b>" + esc(g.b) + '</b><span class="tbb-chip">' + g.ts.length + " trecho(s)</span>" + (nDb ? '<span class="tbb-chip">banco ' + nDb + "</span>" : "") + (nDt ? '<span class="tbb-chip">lista interna ' + nDt + "</span>" : "") + '<span class="sp"></span><button class="tbb-b red" data-delb="' + esc(g.b) + '">🗑 Excluir barramento</button></div>';
        if (op) h += '<table class="tbb-t"><thead><tr><th>Trecho</th><th>Distância</th><th>Equip. LR / RL</th><th></th></tr></thead><tbody>' + g.ts.map(function (t) {
          return "<tr><td><b>" + esc(t.h[1]) + "</b> " + (t.db ? '<span class="tbb-chip">banco</span>' : '<span class="tbb-chip">lista interna</span>') + "</td><td>" + (t.h[2] || 0) + " km</td><td>" + (t.h[3] || []).length + " / " + (t.h[4] || []).length + '</td><td class="ac"><button class="tbb-b blue" data-ed="' + esc(g.b) + '" data-n="' + esc(t.h[1]) + '">✏ Editar</button> <button class="tbb-b red" data-delt="' + esc(g.b) + '" data-n="' + esc(t.h[1]) + '">🗑 Excluir</button></td></tr>';
        }).join("") + "</tbody></table>";
        h += "</div>";
      });
      if (F.length > S.lim) h += '<button class="tbb-b" id="tbb-more" style="width:100%;justify-content:center">Mostrar mais (' + (F.length - S.lim) + " restantes)</button>";
    } else if (S.tab === "dup") {
      h += '<div class="tbb-note">Pares de barramentos com nome quase igual (1 caractere trocado, faltando ou sobrando) e equipamentos em comum. Números vizinhos (ex.: 0341 e 0342) não entram, porque costumam ser rotas diferentes de verdade. <b>Confira antes de excluir.</b></div>';
      if (!D.length) h += '<div class="tbb-c"><div class="tbb-r">Nenhuma duplicidade provável encontrada.</div></div>';
      var byB = {}; G.forEach(function (g) { byB[g.b] = g; });
      D.forEach(function (p) {
        h += '<div class="tbb-c"><div class="tbb-r"><b>' + esc(p.a) + '</b><span style="color:var(--mt)">×</span><b>' + esc(p.b) + '</b><span class="tbb-chip">' + (p.same ? "mesmo nome com separadores diferentes" : p.sh + " equipamento(s) em comum") + "</span></div>" +
          '<table class="tbb-t"><tbody>' + [p.a, p.b].map(function (b, i) { var o = i ? p.a : p.b, g = byB[b]; return "<tr><td><b>" + esc(b) + "</b><div style=\"color:var(--mt);font-size:11px\">" + esc(g.ts.slice(0, 3).map(function (t) { return t.h[1]; }).join(" · ")) + (g.ts.length > 3 ? " …" : "") + "</div></td><td>" + g.ts.length + ' trecho(s)</td><td></td><td class="ac"><button class="tbb-b" data-ver="' + esc(b) + '">Ver</button> <button class="tbb-b red" data-deldup="' + esc(b) + '" data-co="' + esc(o) + '">🗑 Excluir este (correto: ' + esc(o) + ")</button></td></tr>"; }).join("") + "</tbody></table></div>";
      });
    } else {
      h += '<div class="tbb-note">Registro de todas as exclusões, com motivo, justificativa e quem excluiu. "Restaurar" devolve o cadastro como estava (linhas do banco e trechos da lista interna).</div>';
      var K = Object.keys(lotes);
      if (!K.length) h += '<div class="tbb-c"><div class="tbb-r">Nenhuma exclusão registrada.</div></div>';
      K.forEach(function (k) {
        var L = lotes[k], t0 = L[0], j = t0.j || {}, quando = j.em || t0.r.created_at, dt = quando ? new Date(quando).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
        h += '<div class="tbb-c"><div class="tbb-r"><span class="tbb-chip" style="color:#dc2626;border-color:#dc262688">' + (t0.tipo === "BARRAMENTO" ? "BARRAMENTO" : "TRECHO") + "</span><b>" + esc(t0.r.barramento) + "</b>" + (t0.tipo === "TRECHO" ? '<span>' + esc(t0.r.descricao) + "</span>" : '<span class="tbb-chip">' + L.length + " trecho(s)</span>") + '<span class="sp"></span><span style="font-size:11px;color:var(--mt)">' + esc(dt) + (j.por ? " · " + esc(j.por) : "") + '</span><button class="tbb-b" data-rest="' + esc(k) + '">↺ Restaurar</button></div>' +
          '<div style="padding:0 12px 10px;font-size:12px"><b>' + esc(j.motivo || t0.r.estacao_b || "—") + "</b>" + (j.correto ? " · correto: <b>" + esc(j.correto) + "</b>" : "") + '<div style="color:var(--mt);margin-top:2px">' + esc(j.just || "") + "</div></div></div>";
      });
    }
    h += "</div>";
    root.innerHTML = h; bind(lotes);
  }
  function bind(lotes) {
    var $ = function (s) { return root.querySelector(s); }, all = function (s, f) { Array.prototype.forEach.call(root.querySelectorAll(s), f); };
    $("#tbb-x").onclick = close;
    all("[data-tab]", function (b) { b.onclick = function () { S.tab = b.getAttribute("data-tab"); S.msg = ""; render(); }; });
    var q = $("#tbb-q"); if (q) { q.oninput = function () { S.q = q.value; S.lim = 60; var p = q.selectionStart; render(); var n = $("#tbb-q"); n.focus(); try { n.setSelectionRange(p, p); } catch (e) { } }; }
    var mo = $("#tbb-more"); if (mo) mo.onclick = function () { S.lim += 60; render(); };
    all("[data-tg]", function (b) { b.onclick = function () { var k = b.getAttribute("data-tg"); S.open[k] = !S.open[k]; render(); }; });
    all("[data-delb]", function (b) { b.onclick = function () { askBar(b.getAttribute("data-delb")); }; });
    all("[data-deldup]", function (b) { b.onclick = function () { askBar(b.getAttribute("data-deldup"), "dup", b.getAttribute("data-co")); }; });
    all("[data-ver]", function (b) { b.onclick = function () { S.tab = "base"; S.q = b.getAttribute("data-ver"); S.open[S.q] = true; render(); }; });
    all("[data-delt]", function (b) { b.onclick = function () { askTrecho(b.getAttribute("data-delt"), b.getAttribute("data-n")); }; });
    all("[data-ed]", function (b) { b.onclick = function () { var bar = b.getAttribute("data-ed"), n = b.getAttribute("data-n"), h = (A().OA || []).filter(function (x) { return x[0] === bar && x[1] === n; })[0]; if (h && A().edit) A().edit(h); }; });
    all("[data-rest]", function (b) {
      b.onclick = function () {
        var L = lotes[b.getAttribute("data-rest")]; if (!L || S.busy) return;
        if (!window.confirm("Restaurar " + (L[0].tipo === "BARRAMENTO" ? "o barramento " + L[0].r.barramento + " (" + L.length + " trecho(s))" : "o trecho " + L[0].r.descricao) + "?")) return;
        S.busy = true; b.disabled = true; b.textContent = "Restaurando…";
        restaurar(L).then(function () { S.busy = false; S.msg = "✓ Restaurado: " + (L[0].tipo === "BARRAMENTO" ? L[0].r.barramento : L[0].r.descricao) + "."; render(); })
          .catch(function (e) { S.busy = false; S.msg = ""; b.disabled = false; b.textContent = "↺ Restaurar"; window.alert("Erro ao restaurar: " + (e && e.message || e)); });
      };
    });
  }
  function onKey(e) { if (e.key === "Escape" && root && !document.querySelector(".tbb-dlg") && !S.busy) close(); }
  function open(tab) { css(); if (!root) { root = document.createElement("div"); root.className = "tbb"; document.body.appendChild(root); document.addEventListener("keydown", onKey); document.documentElement.style.overflow = "hidden"; } if (tab) S.tab = tab; S.msg = ""; render(); }
  function close() { if (root) { root.remove(); root = null; document.removeEventListener("keydown", onKey); document.documentElement.style.overflow = ""; } }
  window.TBBASE = { open: open, close: close, refresh: function () { if (root && !S.busy) render(); }, askBar: askBar, askTrecho: askTrecho, isOpen: function () { return !!root; } };
})();

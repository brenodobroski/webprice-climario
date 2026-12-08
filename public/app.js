let estadoCatalogo = {
  produtos: [],
  precos: [],
  canais: [],
  filtroTexto: "",
  filtroStatus: "todos",
};

const BRL = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function setStatus(msg) {
  document.getElementById("status-bar").textContent = `[${new Date().toLocaleTimeString(
    "pt-BR"
  )}] ${msg}`;
}

function formatarPreco(valor) {
  if (valor === null || valor === undefined || Number(valor) <= 0) return "—";
  return BRL.format(Number(valor));
}

function formatarDataCurta(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  })} ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

function escaparHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function apiRequest(url, options = {}) {
  const res = await fetch(url, options);
  const rawText = await res.text();

  let data = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error(`HTTP ${res.status}: resposta inválida do servidor.`);
    }
  }

  if (!res.ok) {
    throw new Error(
      data?.erro ||
        `HTTP ${res.status} (${res.statusText || "Erro na API"}) em ${url}`
    );
  }

  if (!data) {
    throw new Error(`HTTP ${res.status}: o servidor retornou resposta vazia.`);
  }

  return data;
}

async function carregarCatalogo() {
  try {
    const data = await apiRequest("/api/catalogo");
    if (!data.ok) throw new Error(data.erro);

    estadoCatalogo.produtos = data.produtos || [];
    estadoCatalogo.precos = data.precos || [];
    estadoCatalogo.canais = data.canais || [];

    renderizarMatriz();
  } catch (err) {
    setStatus(`Erro ao carregar catálogo: ${err.message}`);
  }
}

function renderizarMatriz() {
  const theadRow = document.getElementById("tabela-cabecalho");
  const tbody = document.getElementById("tabela-corpo");

  const canaisConcorrentes = estadoCatalogo.canais.filter(
    (c) => c.slug !== "climario_b2c"
  );

  theadRow.innerHTML = `
    <th>SKU</th>
    <th>EAN</th>
    <th>PRODUTO / MARCA</th>
    <th class="num">CLIMA RIO (À VISTA)</th>
    <th class="num">MELHOR B2B</th>
    <th class="num">GAP R$ / %</th>
    ${canaisConcorrentes
      .map((c) => `<th class="num">${escaparHtml(c.nome.toUpperCase())}</th>`)
      .join("")}
    <th>COLETA</th>
    <th>AÇÕES</th>
  `;

  const totalColunas = 8 + canaisConcorrentes.length;
  const precosPorEan = new Map();

  for (const p of estadoCatalogo.precos) {
    if (!precosPorEan.has(p.ean)) precosPorEan.set(p.ean, {});
    precosPorEan.get(p.ean)[p.canal_slug] = p;
  }

  let kpiTotal = estadoCatalogo.produtos.length;
  let kpiGanhando = 0;
  let kpiPerdendo = 0;
  let kpiRuptura = 0;

  const linhas = [];

  for (const prod of estadoCatalogo.produtos) {
    const mapa = precosPorEan.get(prod.ean) || {};
    const clima = mapa["climario_b2c"];
    const precoClima = clima?.em_estoque ? Number(clima.preco_avista) : null;

    let melhorConc = null;
    let temRupturaConc = false;

    for (const canal of canaisConcorrentes) {
      const item = mapa[canal.slug];
      if (!item) continue;
      if (!item.em_estoque) {
        temRupturaConc = true;
        continue;
      }
      const val = Number(item.preco_avista);
      if (val > 0 && (!melhorConc || val < melhorConc.preco)) {
        melhorConc = { preco: val, nome: item.canal_nome, slug: canal.slug };
      }
    }

    let statusRow = "neutro";
    let gapHtml = "—";
    let gapClass = "";

    if (precoClima && melhorConc) {
      const diff = precoClima - melhorConc.preco;
      const pct = ((diff / melhorConc.preco) * 100).toFixed(1);
      if (diff <= 0) {
        kpiGanhando++;
        statusRow = "ganhando";
        gapClass = "cell-win";
        gapHtml = `${BRL.format(diff)} (${pct}%)`;
      } else {
        kpiPerdendo++;
        statusRow = "perdendo";
        gapClass = "cell-lose";
        gapHtml = `+${BRL.format(diff)} (+${pct}%)`;
      }
    } else if (precoClima && !melhorConc && temRupturaConc) {
      kpiGanhando++;
      statusRow = "ganhando";
    }

    if (temRupturaConc) kpiRuptura++;

    const termo = estadoCatalogo.filtroTexto.toLowerCase();
    if (termo) {
      const alvo = `${prod.ean} ${prod.sku_climario || ""} ${prod.descricao} ${
        prod.marca || ""
      }`.toLowerCase();
      if (!alvo.includes(termo)) continue;
    }

    if (estadoCatalogo.filtroStatus === "perdendo" && statusRow !== "perdendo") continue;
    if (estadoCatalogo.filtroStatus === "ganhando" && statusRow !== "ganhando") continue;
    if (estadoCatalogo.filtroStatus === "ruptura" && !temRupturaConc) continue;

    const datas = Object.values(mapa)
      .map((m) => m.coletado_em)
      .filter(Boolean)
      .sort()
      .reverse();

    const renderCelulaCanal = (slug) => {
      const reg = mapa[slug];
      if (!reg) return `<td class="num">—</td>`;
      const texto = formatarPreco(reg.preco_avista);
      const cls = !reg.em_estoque ? "num cell-ruptura" : "num";
      const titulo = escaparHtml(!reg.em_estoque ? "Sem estoque" : reg.canal_nome);
      if (reg.url_produto) {
        return `<td class="${cls}" title="${titulo}"><a class="price-link" href="${escaparHtml(
          reg.url_produto
        )}" target="_blank" rel="noopener">${texto}</a></td>`;
      }
      return `<td class="${cls}" title="${titulo}">${texto}</td>`;
    };

    const descEscapada = escaparHtml(prod.descricao);
    const eanEscapado = escaparHtml(prod.ean);

    linhas.push(`
      <tr>
        <td><code>${escaparHtml(prod.sku_climario || "—")}</code></td>
        <td><code>${eanEscapado}</code></td>
        <td>
          <div class="prod-desc" title="${descEscapada}">${descEscapada}</div>
          <span class="prod-brand">${escaparHtml(prod.marca || "Marca N/I")}</span>
        </td>
        ${renderCelulaCanal("climario_b2c")}
        <td class="num">
          ${
            melhorConc
              ? `<strong>${formatarPreco(melhorConc.preco)}</strong><span class="prod-brand">${escaparHtml(
                  melhorConc.nome
                )}</span>`
              : "—"
          }
        </td>
        <td class="num ${gapClass}">${gapHtml}</td>
        ${canaisConcorrentes.map((c) => renderCelulaCanal(c.slug)).join("")}
        <td>${formatarDataCurta(datas[0])}</td>
        <td>
          <button class="btn-xs" onclick="recoletarEan('${eanEscapado}')">ATUALIZAR</button>
          <button class="btn-xs" data-ean="${eanEscapado}" data-desc="${descEscapada}" onclick="abrirHistoricoBtn(this)">HIST.</button>
          <button class="btn-xs btn-danger" onclick="removerEan('${eanEscapado}')">X</button>
        </td>
      </tr>
    `);
  }

  document.getElementById("kpi-total").textContent = kpiTotal;
  document.getElementById("kpi-ganhando").textContent = kpiGanhando;
  document.getElementById("kpi-perdendo").textContent = kpiPerdendo;
  document.getElementById("kpi-ruptura").textContent = kpiRuptura;

  tbody.innerHTML =
    linhas.length > 0
      ? linhas.join("")
      : `<tr><td colspan="${totalColunas}" class="empty-cell">Nenhum produto encontrado para o filtro selecionado.</td></tr>`;
}

async function consultarEan(payload) {
  const cep = document.getElementById("input-cep").value;
  setStatus(`Consultando canais em paralelo para EAN ${payload.ean} (CEP ${cep})...`);

  const data = await apiRequest("/api/buscar-ean", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, cep }),
  });

  if (!data.ok) throw new Error(data.erro);

  const resumoCanais = data.resultados
    .map((r) =>
      r.preco_avista !== null
        ? `${r.canal_slug}: ${BRL.format(r.preco_avista)}`
        : `${r.canal_slug}: [${r.erro || "sem preço"}]`
    )
    .join(" | ");

  const validos = data.resultados.filter((r) => r.preco_avista !== null).length;
  setStatus(
    `EAN ${payload.ean} (${validos}/${data.resultados.length}): ${resumoCanais}`
  );
  return data;
}

document.getElementById("form-buscar-ean").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-consultar");
  const ean = document.getElementById("input-ean").value.trim();
  const sku_climario = document.getElementById("input-sku").value.trim();
  const descricao = document.getElementById("input-desc").value.trim();

  btn.disabled = true;
  try {
    await consultarEan({ ean, sku_climario, descricao });
    document.getElementById("input-ean").value = "";
    document.getElementById("input-sku").value = "";
    document.getElementById("input-desc").value = "";
    await carregarCatalogo();
  } catch (err) {
    setStatus(`Erro: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
});

window.recoletarEan = async (ean) => {
  try {
    await consultarEan({ ean });
    await carregarCatalogo();
  } catch (err) {
    setStatus(`Erro ao atualizar ${ean}: ${err.message}`);
  }
};

window.removerEan = async (ean) => {
  if (!confirm(`Remover o EAN ${ean} e todo o seu histórico?`)) return;
  try {
    const data = await apiRequest(`/api/catalogo?ean=${encodeURIComponent(ean)}`, {
      method: "DELETE",
    });
    if (!data.ok) throw new Error(data.erro);
    setStatus(`EAN ${ean} removido.`);
    await carregarCatalogo();
  } catch (err) {
    setStatus(`Erro ao remover: ${err.message}`);
  }
};

window.abrirHistoricoBtn = (btn) => {
  const ean = btn.getAttribute("data-ean");
  const descricao = btn.getAttribute("data-desc") || "";
  window.abrirHistorico(ean, descricao);
};

window.abrirHistorico = async (ean, descricao) => {
  document.getElementById("titulo-historico").textContent = `HISTÓRICO // ${ean} - ${descricao}`;
  const corpo = document.getElementById("corpo-historico");
  corpo.innerHTML = `<tr><td colspan="6" class="empty-cell">Buscando registros...</td></tr>`;
  document.getElementById("modal-historico").classList.remove("hidden");

  try {
    const data = await apiRequest(`/api/historico?ean=${encodeURIComponent(ean)}`);
    if (!data.ok) throw new Error(data.erro);

    corpo.innerHTML =
      data.historico.length > 0
        ? data.historico
            .map(
              (h) => `
          <tr>
            <td>${formatarDataCurta(h.coletado_em)}</td>
            <td>${escaparHtml(h.canal_nome)}</td>
            <td class="num">${formatarPreco(h.preco_avista)}</td>
            <td class="num">${formatarPreco(h.preco_parcelado)}</td>
            <td>${h.em_estoque ? "Disponível" : "Ruptura"}</td>
            <td>${escaparHtml(h.cep_referencia || "—")}</td>
          </tr>`
            )
            .join("")
        : `<tr><td colspan="6" class="empty-cell">Sem histórico gravado.</td></tr>`;
  } catch (err) {
    corpo.innerHTML = `<tr><td colspan="6" class="empty-cell">${escaparHtml(err.message)}</td></tr>`;
  }
};

// Atualização em lote de todos os produtos cadastrados
document.getElementById("btn-reprocessar-tudo").addEventListener("click", async () => {
  const total = estadoCatalogo.produtos.length;
  if (!total) return;

  const btn = document.getElementById("btn-reprocessar-tudo");
  btn.disabled = true;

  for (let i = 0; i < total; i++) {
    const prod = estadoCatalogo.produtos[i];
    setStatus(`Varredura geral (${i + 1}/${total}): EAN ${prod.ean}...`);
    try {
      await consultarEan({ ean: prod.ean });
    } catch {
      // Continua o lote mesmo se um item falhar
    }
  }

  await carregarCatalogo();
  setStatus(`Varredura geral concluída (${total} itens).`);
  btn.disabled = false;
});

// Importação de lote colado
document.getElementById("btn-abrir-lote").addEventListener("click", () => {
  document.getElementById("modal-lote").classList.remove("hidden");
});

document.getElementById("btn-executar-lote").addEventListener("click", async () => {
  const linhas = document
    .getElementById("textarea-lote")
    .value.split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (!linhas.length) return;
  const btn = document.getElementById("btn-executar-lote");
  btn.disabled = true;

  for (let i = 0; i < linhas.length; i++) {
    const [ean, sku_climario, descricao] = linhas[i].split(";").map((s) => s.trim());
    if (!ean) continue;
    setStatus(`Importando lote (${i + 1}/${linhas.length}): ${ean}...`);
    try {
      await consultarEan({ ean, sku_climario, descricao });
    } catch {
      // Segue para o próximo EAN
    }
  }

  document.getElementById("textarea-lote").value = "";
  document.getElementById("modal-lote").classList.add("hidden");
  await carregarCatalogo();
  btn.disabled = false;
});

// Gestão de Sessões B2B
document.getElementById("btn-abrir-b2b").addEventListener("click", async () => {
  document.getElementById("modal-b2b").classList.remove("hidden");
  try {
    const data = await apiRequest("/api/sessao-b2b");
    if (!data.ok) throw new Error(data.erro);

    const lista = document.getElementById("lista-sessoes-b2b");
    const select = document.getElementById("select-canal-b2b");

    lista.innerHTML = data.canais
      .map(
        (c) => `
      <div class="b2b-item">
        <div>
          <strong>${escaparHtml(c.nome)}</strong>
          <span class="prod-brand">Última atualização: ${formatarDataCurta(c.atualizado_em)}</span>
        </div>
        <span class="${c.valido ? "text-green" : "text-red"}">
          ${c.valido ? "SESSÃO ATIVA" : "EXPIRADA / PENDENTE"}
        </span>
      </div>`
      )
      .join("");

    select.innerHTML = data.canais
      .map((c) => `<option value="${c.id}">${escaparHtml(c.nome)}</option>`)
      .join("");
  } catch (err) {
    setStatus(`Erro ao carregar sessões B2B: ${err.message}`);
  }
});

document.getElementById("form-sessao-b2b").addEventListener("submit", async (e) => {
  e.preventDefault();
  const canal_id = document.getElementById("select-canal-b2b").value;
  const cookie_raw = document.getElementById("input-cookie-b2b").value;
  const authorization = document.getElementById("input-auth-b2b").value;

  try {
    const data = await apiRequest("/api/sessao-b2b", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canal_id, cookie_raw, authorization }),
    });

    if (!data.ok) throw new Error(data.erro);

    document.getElementById("input-cookie-b2b").value = "";
    document.getElementById("input-auth-b2b").value = "";
    document.getElementById("modal-b2b").classList.add("hidden");
    setStatus("Sessão B2B atualizada no Supabase.");
  } catch (err) {
    alert(err.message);
  }
});

// Fechamento de modais e filtros
document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.getElementById(btn.dataset.close).classList.add("hidden");
  });
});

document.getElementById("filtro-texto").addEventListener("input", (e) => {
  estadoCatalogo.filtroTexto = e.target.value;
  renderizarMatriz();
});

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    estadoCatalogo.filtroStatus = btn.dataset.filter;
    renderizarMatriz();
  });
});

carregarCatalogo();
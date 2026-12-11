const estado = {
  extratores: [],
  robos: [],
  extratorAtivoId: null,
  itensAtuais: [],
  dadosNaoSalvos: false,
  executando: false,
  cancelarExecucao: false,
  itensBanco: [],
};

const BRL = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function escaparHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatarPreco(valor) {
  if (valor === null || valor === undefined || Number(valor) <= 0) return "—";
  return BRL.format(Number(valor));
}

function formatarFrete(valor) {
  if (valor === null || valor === undefined) return "—";
  if (Number(valor) === 0) return "Grátis";
  return BRL.format(Number(valor));
}

function formatarData(iso) {
  if (!iso) return "Nunca executado";
  const d = new Date(iso);
  return `${d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  })} às ${d.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function setStatus(texto) {
  document.getElementById("barra-status").textContent = `[${new Date().toLocaleTimeString(
    "pt-BR"
  )}] ${texto}`;
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, options);
  const raw = await res.text();
  let data = null;

  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`HTTP ${res.status}: resposta inválida do servidor.`);
    }
  }

  if (!res.ok) {
    throw new Error(data?.erro || `Erro HTTP ${res.status}`);
  }

  return data;
}

// ============================================================================
// NAVEGAÇÃO ENTRE ABAS
// ============================================================================

document.querySelectorAll(".nav-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    const view = btn.dataset.view;
    document.getElementById("view-categorias").classList.toggle("hidden", view !== "categorias");
    document.getElementById("view-banco").classList.toggle("hidden", view !== "banco");

    if (view === "banco") {
      carregarBaseSalva();
    }
  });
});

// ============================================================================
// CARREGAMENTO E AGRUPAMENTO POR EMPRESA -> CATEGORIA
// ============================================================================

async function carregarExtratores(selecionarId = null) {
  try {
    const data = await apiFetch("/api/extratores");
    estado.extratores = data.extratores || [];
    estado.robos = data.robos || [];

    preencherSelectRobos();
    preencherDatalistEmpresas();
    renderizarSidebarEmpresas();

    const alvoId =
      selecionarId ||
      estado.extratorAtivoId ||
      (estado.extratores[0] ? estado.extratores[0].id : null);

    if (alvoId && estado.extratores.some((e) => e.id === alvoId)) {
      await selecionarExtrator(alvoId);
    } else {
      limparPainelAtivo();
    }
  } catch (err) {
    setStatus(`Erro ao carregar extratores: ${err.message}`);
  }
}

function preencherSelectRobos() {
  const select = document.getElementById("ext-robo");
  select.innerHTML = estado.robos
    .map((r) => `<option value="${escaparHtml(r.id)}">${escaparHtml(r.nome)}</option>`)
    .join("");
  atualizarDescricaoRobo();
}

function atualizarDescricaoRobo() {
  const id = document.getElementById("ext-robo").value;
  const robo = estado.robos.find((r) => r.id === id);
  document.getElementById("ext-robo-desc").textContent = robo ? robo.descricao : "";
}

document.getElementById("ext-robo").addEventListener("change", atualizarDescricaoRobo);

function preencherDatalistEmpresas() {
  const empresasUnicas = Array.from(
    new Set(estado.extratores.map((e) => e.empresa).filter(Boolean))
  ).sort();

  document.getElementById("datalist-empresas").innerHTML = empresasUnicas
    .map((emp) => `<option value="${escaparHtml(emp)}"></option>`)
    .join("");
}

function renderizarSidebarEmpresas() {
  const container = document.getElementById("lista-empresas");
  document.getElementById("contador-extratores").textContent = estado.extratores.length;

  if (estado.extratores.length === 0) {
    container.innerHTML = `<div class="empty-state">Nenhum extrator cadastrado.<br/>Clique em <strong>+ Novo Extrator</strong>.</div>`;
    return;
  }

  const porEmpresa = new Map();
  for (const ext of estado.extratores) {
    if (!porEmpresa.has(ext.empresa)) {
      porEmpresa.set(ext.empresa, []);
    }
    porEmpresa.get(ext.empresa).push(ext);
  }

  const blocos = [];
  for (const [empresa, lista] of porEmpresa.entries()) {
    const itensHtml = lista
      .map((ext) => {
        const ativo = ext.id === estado.extratorAtivoId ? "active" : "";
        const infoBanco =
          ext.total_itens > 0
            ? `${ext.total_itens} itens • ${formatarData(ext.ultimo_run_em)}`
            : `Sem dados salvos • robô: ${ext.robo}`;

        return `
          <div class="category-item ${ativo}" data-id="${ext.id}">
            <div class="cat-info">
              <span class="cat-name">${escaparHtml(ext.categoria)}</span>
              <span class="cat-sub">${escaparHtml(infoBanco)}</span>
            </div>
            <div class="cat-actions">
              <button
                type="button"
                class="btn-icon"
                title="Editar categoria"
                data-edit="${ext.id}"
              >✎</button>
              <button
                type="button"
                class="btn-icon"
                title="Excluir categoria"
                data-del="${ext.id}"
              >✕</button>
            </div>
          </div>
        `;
      })
      .join("");

    blocos.push(`
      <div class="company-card">
        <div class="company-title">
          <span>${escaparHtml(empresa)}</span>
          <span class="muted-count">${lista.length}</span>
        </div>
        <div class="category-list">${itensHtml}</div>
      </div>
    `);
  }

  container.innerHTML = blocos.join("");

  container.querySelectorAll(".category-item").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-edit]") || e.target.closest("[data-del]")) return;
      if (estado.executando) return;
      selecionarExtrator(Number(el.dataset.id));
    });
  });

  container.querySelectorAll("[data-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ext = estado.extratores.find((x) => x.id === Number(btn.dataset.edit));
      if (ext) abrirModalExtrator(ext);
    });
  });

  container.querySelectorAll("[data-del]").forEach((btn) => {
    btn.addEventListener("click", () => excluirExtrator(Number(btn.dataset.del)));
  });
}

function limparPainelAtivo() {
  estado.extratorAtivoId = null;
  estado.itensAtuais = [];
  estado.dadosNaoSalvos = false;
  document.getElementById("ativo-empresa").textContent = "—";
  document.getElementById("ativo-categoria").textContent = "Selecione uma categoria";
  document.getElementById("ativo-robo").textContent = "robô: —";
  document.getElementById("ativo-url").textContent = "—";
  document.getElementById("ativo-url").href = "#";
  document.getElementById("btn-play").disabled = true;
  document.getElementById("btn-atualizar-banco").disabled = true;
  document.getElementById("btn-baixar-csv").disabled = true;
  renderizarTabelaItens();
}

async function selecionarExtrator(id) {
  const ext = estado.extratores.find((e) => e.id === id);
  if (!ext) return;

  estado.extratorAtivoId = ext.id;
  estado.dadosNaoSalvos = false;
  renderizarSidebarEmpresas();

  document.getElementById("ativo-empresa").textContent = ext.empresa;
  document.getElementById("ativo-categoria").textContent = ext.categoria;
  document.getElementById("ativo-robo").textContent = `robô: ${ext.robo}`;

  const linkEl = document.getElementById("ativo-url");
  linkEl.textContent = ext.url;
  linkEl.href = ext.url;

  document.getElementById("btn-play").disabled = false;
  document.getElementById("btn-atualizar-banco").disabled = true;

  // Carrega último snapshot salvo no banco para essa categoria
  setStatus(`Carregando dados salvos de ${ext.empresa} › ${ext.categoria}...`);
  try {
    const data = await apiFetch(`/api/salvar-extracao?extrator_id=${ext.id}`);
    estado.itensAtuais = data.items || [];
    atualizarSelectMarcas(estado.itensAtuais, "filtro-marca");
    renderizarTabelaItens();

    if (estado.itensAtuais.length > 0) {
      setStatus(
        `${estado.itensAtuais.length} itens carregados do banco (última atualização: ${formatarData(
          ext.ultimo_run_em
        )}). Clique em Play para reextrair.`
      );
    } else {
      setStatus(`Categoria pronta. Clique em Play para extrair da URL.`);
    }
  } catch (err) {
    estado.itensAtuais = [];
    renderizarTabelaItens();
    setStatus(`Pronto para executar Play (${err.message}).`);
  }
}

// ============================================================================
// EXECUÇÃO DO ROBÔ (BOTÃO PLAY)
// ============================================================================

document.getElementById("btn-play").addEventListener("click", async () => {
  const ext = estado.extratores.find((e) => e.id === estado.extratorAtivoId);
  if (!ext || estado.executando) return;

  const cep = document.getElementById("input-cep").value;

  estado.executando = true;
  estado.cancelarExecucao = false;
  estado.itensAtuais = [];
  estado.dadosNaoSalvos = false;

  document.getElementById("btn-play").classList.add("hidden");
  document.getElementById("btn-parar").classList.remove("hidden");
  document.getElementById("btn-atualizar-banco").disabled = true;
  document.getElementById("btn-baixar-csv").disabled = true;

  atualizarSelectMarcas([], "filtro-marca");
  renderizarTabelaItens();

  const vistos = new Set();
  let pagina = 1;
  const maxPaginas = 60;

  try {
    while (pagina <= maxPaginas) {
      if (estado.cancelarExecucao) {
        setStatus(`Extração interrompida pelo usuário (${estado.itensAtuais.length} itens coletados).`);
        break;
      }

      setStatus(
        `Executando robô [${ext.robo}] — Página ${pagina} (${estado.itensAtuais.length} itens coletados)...`
      );

      const res = await apiFetch("/api/rodar-extrator", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          robo: ext.robo,
          url: ext.url,
          cep,
          pagina,
        }),
      });

      const novos = res.items || [];
      let adicionados = 0;

      for (const item of novos) {
        const chave = item.sku || item.link || `${item.descricao}-${item.ean}`;
        if (!vistos.has(chave)) {
          vistos.add(chave);
          estado.itensAtuais.push(item);
          adicionados++;
        }
      }

      atualizarSelectMarcas(estado.itensAtuais, "filtro-marca");
      renderizarTabelaItens();

      if (!res.tem_mais || adicionados === 0) {
        setStatus(
          `Extração concluída: ${estado.itensAtuais.length} itens extraídos. Clique em "Atualizar Banco" para salvar ou baixe o CSV.`
        );
        break;
      }

      pagina++;
    }
  } catch (err) {
    setStatus(`Erro durante a extração: ${err.message}`);
  } finally {
    estado.executando = false;
    document.getElementById("btn-play").classList.remove("hidden");
    document.getElementById("btn-parar").classList.add("hidden");

    const temItens = estado.itensAtuais.length > 0;
    estado.dadosNaoSalvos = temItens;
    document.getElementById("btn-atualizar-banco").disabled = !temItens;
    document.getElementById("btn-baixar-csv").disabled = !temItens;
  }
});

document.getElementById("btn-parar").addEventListener("click", () => {
  estado.cancelarExecucao = true;
});

// ============================================================================
// ATUALIZAR BANCO DE DADOS (SUBIR EXTRAÇÃO)
// ============================================================================

document.getElementById("btn-atualizar-banco").addEventListener("click", async () => {
  const ext = estado.extratores.find((e) => e.id === estado.extratorAtivoId);
  if (!ext || estado.itensAtuais.length === 0) return;

  const btn = document.getElementById("btn-atualizar-banco");
  const cep = document.getElementById("input-cep").value;

  btn.disabled = true;
  setStatus(`Gravando ${estado.itensAtuais.length} itens no banco de dados...`);

  try {
    const res = await apiFetch("/api/salvar-extracao", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        extrator_id: ext.id,
        empresa: ext.empresa,
        categoria: ext.categoria,
        url: ext.url,
        robo: ext.robo,
        cep,
        items: estado.itensAtuais,
      }),
    });

    estado.dadosNaoSalvos = false;
    ext.total_itens = res.total_salvo;
    ext.ultimo_run_em = res.atualizado_em;
    renderizarSidebarEmpresas();

    setStatus(
      `Banco atualizado com sucesso: ${res.total_salvo} itens salvos (${res.total_eans_historico} EANs sincronizados no histórico).`
    );
  } catch (err) {
    btn.disabled = false;
    setStatus(`Erro ao salvar no banco: ${err.message}`);
  }
});

// ============================================================================
// EXPORTAR CSV (EXCEL PT-BR)
// ============================================================================

function gerarDownloadCsv(items, nomeArquivo) {
  if (!items || items.length === 0) return;

  const numBr = (v) =>
    v !== null && v !== undefined && v !== ""
      ? Number(v).toFixed(2).replace(".", ",")
      : "";

  const cabecalho = [
    "Empresa",
    "Categoria",
    "SKU",
    "EAN",
    "Descricao",
    "Marca",
    "PrecoVista",
    "PrecoParcelado",
    "Parcelamento",
    "Frete",
    "PrazoFrete",
    "Transportadora",
    "Estoque",
    "Link",
  ];

  const linhas = [cabecalho.join(";")];

  for (const it of items) {
    const eanExcel = it.ean ? `="${it.ean}"` : "";
    linhas.push(
      [
        `"${String(it.empresa || "").replace(/"/g, '""')}"`,
        `"${String(it.categoria || "").replace(/"/g, '""')}"`,
        it.sku || "",
        eanExcel,
        `"${String(it.descricao || "").replace(/"/g, '""')}"`,
        `"${String(it.marca || "").replace(/"/g, '""')}"`,
        numBr(it.preco_avista),
        numBr(it.preco_parcelado),
        `"${String(it.parcelas_texto || "").replace(/"/g, '""')}"`,
        numBr(it.frete_valor),
        `"${String(it.frete_prazo || "").replace(/"/g, '""')}"`,
        `"${String(it.frete_transportadora || "").replace(/"/g, '""')}"`,
        it.em_estoque ? "Disponivel" : "Indisponivel",
        it.link || "",
      ].join(";")
    );
  }

  const blob = new Blob(["\uFEFF" + linhas.join("\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

document.getElementById("btn-baixar-csv").addEventListener("click", () => {
  const ext = estado.extratores.find((e) => e.id === estado.extratorAtivoId);
  if (!ext || estado.itensAtuais.length === 0) return;

  const itensComMeta = estado.itensAtuais.map((it) => ({
    ...it,
    empresa: ext.empresa,
    categoria: ext.categoria,
  }));

  const slug = `${ext.empresa}_${ext.categoria}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_");
  const data = new Date().toISOString().slice(0, 10);
  gerarDownloadCsv(itensComMeta, `${slug}_${data}.csv`);
});

// ============================================================================
// FILTROS (PESQUISA SKU/EAN/NOME E MARCA) + RENDERIZAÇÃO DA TABELA
// ============================================================================

function atualizarSelectMarcas(items, selectId) {
  const select = document.getElementById(selectId);
  const valorAtual = select.value;

  const contagem = new Map();
  for (const it of items) {
    const marca = String(it.marca || "").trim();
    if (marca) {
      contagem.set(marca, (contagem.get(marca) || 0) + 1);
    }
  }

  const marcasOrdenadas = Array.from(contagem.entries()).sort((a, b) =>
    a[0].localeCompare(b[0], "pt-BR")
  );

  select.innerHTML =
    `<option value="">Todas as marcas (${items.length})</option>` +
    marcasOrdenadas
      .map(
        ([marca, qtd]) =>
          `<option value="${escaparHtml(marca)}">${escaparHtml(marca)} (${qtd})</option>`
      )
      .join("");

  if (marcasOrdenadas.some(([m]) => m === valorAtual)) {
    select.value = valorAtual;
  }
}

function renderizarTabelaItens() {
  const tbody = document.getElementById("tabela-itens");
  const btnCsv = document.getElementById("btn-baixar-csv");
  btnCsv.disabled = estado.itensAtuais.length === 0;

  const termo = document.getElementById("filtro-busca").value.trim().toLowerCase();
  const marcaFiltro = document.getElementById("filtro-marca").value;
  const estoqueFiltro = document.getElementById("filtro-estoque").value;

  const filtrados = estado.itensAtuais.filter((it) => {
    if (marcaFiltro && String(it.marca || "").trim() !== marcaFiltro) {
      return false;
    }
    if (estoqueFiltro === "disponivel" && !it.em_estoque) return false;
    if (estoqueFiltro === "indisponivel" && it.em_estoque) return false;

    if (termo) {
      const alvo = `${it.sku} ${it.ean} ${it.descricao} ${it.marca}`.toLowerCase();
      if (!alvo.includes(termo)) return false;
    }
    return true;
  });

  document.getElementById("contador-itens").textContent =
    filtrados.length === estado.itensAtuais.length
      ? `${estado.itensAtuais.length} itens`
      : `Exibindo ${filtrados.length} de ${estado.itensAtuais.length} itens`;

  if (filtrados.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" class="empty-cell">
          ${
            estado.itensAtuais.length === 0
              ? 'Nenhum item carregado. Clique em <strong>Play</strong> para iniciar a coleta.'
              : "Nenhum produto encontrado com os filtros aplicados."
          }
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtrados
    .map((it) => {
      const desc = escaparHtml(it.descricao);
      const nomeHtml = it.link
        ? `<a class="prod-link" href="${escaparHtml(it.link)}" target="_blank" rel="noopener">${desc}</a>`
        : `<span class="prod-link">${desc}</span>`;

      const freteCls = it.frete_valor === 0 ? "num frete-gratis" : "num";

      return `
        <tr>
          <td class="code-cell">${escaparHtml(it.sku || "—")}</td>
          <td class="code-cell">${escaparHtml(it.ean || "—")}</td>
          <td>${nomeHtml}</td>
          <td>${escaparHtml(it.marca || "—")}</td>
          <td class="num"><strong>${formatarPreco(it.preco_avista)}</strong></td>
          <td class="num">
            ${formatarPreco(it.preco_parcelado)}
            ${
              it.parcelas_texto
                ? `<span class="sub-detail">${escaparHtml(it.parcelas_texto)}</span>`
                : ""
            }
          </td>
          <td class="${freteCls}">
            ${formatarFrete(it.frete_valor)}
            ${
              it.frete_transportadora
                ? `<span class="sub-detail">${escaparHtml(it.frete_transportadora)}</span>`
                : ""
            }
          </td>
          <td>${escaparHtml(it.frete_prazo || "—")}</td>
          <td>
            ${
              it.em_estoque
                ? `<span class="badge-ok">Em estoque</span>`
                : `<span class="badge-out">Indisponível</span>`
            }
          </td>
        </tr>
      `;
    })
    .join("");
}

document.getElementById("filtro-busca").addEventListener("input", renderizarTabelaItens);
document.getElementById("filtro-marca").addEventListener("change", renderizarTabelaItens);
document.getElementById("filtro-estoque").addEventListener("change", renderizarTabelaItens);

// ============================================================================
// ABA 2: BASE CONSOLIDADA SALVA NO BANCO
// ============================================================================

async function carregarBaseSalva() {
  const tbody = document.getElementById("tabela-banco");
  tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">Carregando registros salvos...</td></tr>`;

  try {
    const data = await apiFetch("/api/salvar-extracao?todos=true");
    estado.itensBanco = data.items || [];

    const empresas = Array.from(
      new Set(estado.itensBanco.map((i) => i.empresa).filter(Boolean))
    ).sort();

    document.getElementById("banco-empresa").innerHTML =
      `<option value="">Todas as empresas</option>` +
      empresas
        .map((emp) => `<option value="${escaparHtml(emp)}">${escaparHtml(emp)}</option>`)
        .join("");

    atualizarSelectMarcas(estado.itensBanco, "banco-marca");
    renderizarTabelaBanco();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">${escaparHtml(
      err.message
    )}</td></tr>`;
  }
}

function renderizarTabelaBanco() {
  const tbody = document.getElementById("tabela-banco");
  const busca = document.getElementById("banco-busca").value.trim().toLowerCase();
  const empFiltro = document.getElementById("banco-empresa").value;
  const marcaFiltro = document.getElementById("banco-marca").value;

  const filtrados = estado.itensBanco.filter((it) => {
    if (empFiltro && it.empresa !== empFiltro) return false;
    if (marcaFiltro && it.marca !== marcaFiltro) return false;
    if (busca) {
      const alvo = `${it.sku} ${it.ean} ${it.descricao} ${it.marca} ${it.categoria}`.toLowerCase();
      if (!alvo.includes(busca)) return false;
    }
    return true;
  });

  document.getElementById("banco-contador").textContent = `${filtrados.length} registros`;
  document.getElementById("btn-csv-banco").disabled = filtrados.length === 0;

  if (filtrados.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">Nenhum registro encontrado no banco.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtrados
    .map((it) => {
      const desc = escaparHtml(it.descricao);
      const nomeHtml = it.link
        ? `<a class="prod-link" href="${escaparHtml(it.link)}" target="_blank" rel="noopener">${desc}</a>`
        : desc;

      return `
        <tr>
          <td><strong>${escaparHtml(it.empresa)}</strong></td>
          <td>${escaparHtml(it.categoria)}</td>
          <td class="code-cell">${escaparHtml(it.sku || "—")}</td>
          <td class="code-cell">${escaparHtml(it.ean || "—")}</td>
          <td>${nomeHtml}</td>
          <td>${escaparHtml(it.marca || "—")}</td>
          <td class="num"><strong>${formatarPreco(it.preco_avista)}</strong></td>
          <td class="num">${formatarPreco(it.preco_parcelado)}</td>
          <td class="num">${formatarFrete(it.frete_valor)}</td>
          <td>${formatarData(it.atualizado_em)}</td>
        </tr>
      `;
    })
    .join("");
}

document.getElementById("banco-busca").addEventListener("input", renderizarTabelaBanco);
document.getElementById("banco-empresa").addEventListener("change", renderizarTabelaBanco);
document.getElementById("banco-marca").addEventListener("change", renderizarTabelaBanco);
document.getElementById("btn-recarregar-banco").addEventListener("click", carregarBaseSalva);
document.getElementById("btn-csv-banco").addEventListener("click", () => {
  gerarDownloadCsv(
    estado.itensBanco,
    `base_completa_${new Date().toISOString().slice(0, 10)}.csv`
  );
});

// ============================================================================
// MODAL CRIAR / EDITAR / EXCLUIR EXTRATOR
// ============================================================================

function abrirModalExtrator(ext = null) {
  document.getElementById("modal-extrator-titulo").textContent = ext
    ? "Editar Extrator"
    : "Novo Extrator de Categoria";
  document.getElementById("ext-id").value = ext ? ext.id : "";
  document.getElementById("ext-empresa").value = ext ? ext.empresa : "Clima Rio";
  document.getElementById("ext-categoria").value = ext ? ext.categoria : "";
  document.getElementById("ext-url").value = ext ? ext.url : "";
  document.getElementById("ext-robo").value = ext
    ? ext.robo
    : estado.robos[0]?.id || "climario";
  atualizarDescricaoRobo();

  document.getElementById("modal-extrator").classList.remove("hidden");
}

function fecharModalExtrator() {
  document.getElementById("modal-extrator").classList.add("hidden");
}

document.getElementById("btn-novo-extrator").addEventListener("click", () => abrirModalExtrator());
document.getElementById("btn-fechar-modal").addEventListener("click", fecharModalExtrator);
document.getElementById("btn-cancelar-modal").addEventListener("click", fecharModalExtrator);

document.getElementById("form-extrator").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn-salvar-extrator");
  btn.disabled = true;

  try {
    const res = await apiFetch("/api/extratores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: document.getElementById("ext-id").value || null,
        empresa: document.getElementById("ext-empresa").value.trim(),
        categoria: document.getElementById("ext-categoria").value.trim(),
        url: document.getElementById("ext-url").value.trim(),
        robo: document.getElementById("ext-robo").value,
      }),
    });

    fecharModalExtrator();
    await carregarExtratores(res.extrator?.id || null);
    setStatus("Extrator salvo com sucesso.");
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
  }
});

async function excluirExtrator(id) {
  const ext = estado.extratores.find((e) => e.id === id);
  if (!ext) return;
  if (!confirm(`Excluir a categoria "${ext.categoria}" da empresa "${ext.empresa}"?`)) {
    return;
  }

  try {
    await apiFetch(`/api/extratores?id=${id}`, { method: "DELETE" });
    if (estado.extratorAtivoId === id) {
      estado.extratorAtivoId = null;
    }
    await carregarExtratores();
    setStatus("Extrator removido.");
  } catch (err) {
    alert(err.message);
  }
}

// Inicialização
carregarExtratores();
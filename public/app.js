const estado = {
  extratores: [],
  robos: [],
  empresaAtiva: "",
  extratorAtivoId: null,
  itensAtuais: [],
  executando: false,
  cancelarExecucao: false,
  itensBanco: [],
  filtros: {
    marca: "",
    estoque: "todos",
    bancoEmpresa: "",
    bancoMarca: "",
    roboConfig: "climario",
  },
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
  if (!iso) return "Nunca";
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
// COMPONENTE DE DROPDOWN CUSTOMIZADO (<DIV>)
// ============================================================================

const dropdownRegistry = new Map();

function fecharTodosDropdowns(excetoId = null) {
  dropdownRegistry.forEach((inst, id) => {
    if (id !== excetoId) {
      inst.root.classList.remove("open");
      inst.menu.classList.add("hidden");
    }
  });
}

document.addEventListener("click", (e) => {
  if (!e.target.closest(".ui-dropdown")) {
    fecharTodosDropdowns();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    fecharTodosDropdowns();
  }
});

function initDropdown(id, onChange) {
  const root = document.getElementById(id);
  const trigger = root.querySelector(".ui-dd-trigger");
  const labelEl = root.querySelector(".ui-dd-label");
  const menu = root.querySelector(".ui-dd-menu");

  const inst = {
    root,
    trigger,
    labelEl,
    menu,
    value: "",
    options: [],
    onChange,
  };

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    if (estado.executando && id === "dd-empresa-ativa") return;
    const aberto = root.classList.contains("open");
    fecharTodosDropdowns(aberto ? null : id);
    root.classList.toggle("open", !aberto);
    menu.classList.toggle("hidden", aberto);
  });

  dropdownRegistry.set(id, inst);
  return inst;
}

function setDropdownOptions(id, options, selectedValue) {
  const inst = dropdownRegistry.get(id);
  if (!inst) return;

  inst.options = options;
  const existe = options.some((o) => String(o.value) === String(selectedValue));
  inst.value = existe
    ? String(selectedValue)
    : options[0]
      ? String(options[0].value)
      : "";

  const atual = options.find((o) => String(o.value) === inst.value);
  inst.labelEl.textContent = atual ? atual.label : "Selecione";

  inst.menu.innerHTML = options
    .map((opt) => {
      const sel = String(opt.value) === inst.value;
      return `
        <button type="button" class="ui-dd-option ${sel ? "selected" : ""}" data-val="${escaparHtml(
        opt.value
      )}">
          <span>${escaparHtml(opt.label)}</span>
          <span class="ui-dd-meta">
            ${opt.meta ? `<span>${escaparHtml(opt.meta)}</span>` : ""}
            ${sel ? `<i class="fas fa-check"></i>` : ""}
          </span>
        </button>
      `;
    })
    .join("");

  inst.menu.querySelectorAll(".ui-dd-option").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const val = btn.getAttribute("data-val");
      setDropdownValue(id, val, true);
      fecharTodosDropdowns();
    });
  });
}

function setDropdownValue(id, value, dispararEvento = false) {
  const inst = dropdownRegistry.get(id);
  if (!inst) return;

  inst.value = String(value);
  const atual = inst.options.find((o) => String(o.value) === inst.value);
  if (atual) {
    inst.labelEl.textContent = atual.label;
  }

  inst.menu.querySelectorAll(".ui-dd-option").forEach((btn) => {
    const sel = btn.getAttribute("data-val") === inst.value;
    btn.classList.toggle("selected", sel);
    const metaEl = btn.querySelector(".ui-dd-meta");
    const opt = inst.options.find(
      (o) => String(o.value) === btn.getAttribute("data-val")
    );
    if (metaEl && opt) {
      metaEl.innerHTML = `${opt.meta ? `<span>${escaparHtml(opt.meta)}</span>` : ""}${
        sel ? `<i class="fas fa-check"></i>` : ""
      }`;
    }
  });

  if (dispararEvento && typeof inst.onChange === "function") {
    inst.onChange(inst.value);
  }
}

// Inicializa todos os dropdowns customizados
initDropdown("dd-empresa-ativa", async (novaEmpresa) => {
  if (estado.executando) return;
  estado.empresaAtiva = novaEmpresa;
  const primeiraCat = estado.extratores.find((x) => x.empresa === novaEmpresa);
  renderizarAbasCategorias();
  if (primeiraCat) {
    await selecionarExtrator(primeiraCat.id);
  }
});

initDropdown("dd-filtro-marca", (val) => {
  estado.filtros.marca = val;
  renderizarTabelaItens();
});

initDropdown("dd-filtro-estoque", (val) => {
  estado.filtros.estoque = val;
  renderizarTabelaItens();
});

setDropdownOptions(
  "dd-filtro-estoque",
  [
    { value: "todos", label: "Todos os status" },
    { value: "disponivel", label: "Em estoque" },
    { value: "indisponivel", label: "Indisponível" },
  ],
  "todos"
);

initDropdown("dd-banco-empresa", (val) => {
  estado.filtros.bancoEmpresa = val;
  renderizarTabelaBanco();
});

initDropdown("dd-banco-marca", (val) => {
  estado.filtros.bancoMarca = val;
  renderizarTabelaBanco();
});

initDropdown("dd-ext-robo", (val) => {
  estado.filtros.roboConfig = val;
  atualizarAjudaRobo();
});

// ============================================================================
// SIDEBAR & NAVEGAÇÃO ENTRE MENUS
// ============================================================================

function ocultarTooltipSidebar() {
  const tip = document.getElementById("sidebar-tooltip");
  if (tip) tip.classList.add("hidden");
}

document.getElementById("btn-expandir-sidebar").addEventListener("click", () => {
  document.getElementById("sidebar").classList.remove("sidebar-collapsed");
  document.getElementById("main-content").classList.remove("sidebar-collapsed-margin");
  ocultarTooltipSidebar();
});

document.getElementById("btn-recolher-sidebar").addEventListener("click", () => {
  document.getElementById("sidebar").classList.add("sidebar-collapsed");
  document.getElementById("main-content").classList.add("sidebar-collapsed-margin");
  ocultarTooltipSidebar();
});

function toggleMobileSidebar(abrir) {
  const sidebar = document.getElementById("sidebar");
  const backdrop = document.getElementById("sidebar-backdrop");
  sidebar.classList.toggle("mobile-open", abrir);
  backdrop.classList.toggle("hidden", !abrir);
  ocultarTooltipSidebar();
}

document
  .getElementById("btn-mobile-menu")
  .addEventListener("click", () => toggleMobileSidebar(true));
document
  .getElementById("btn-fechar-mobile")
  .addEventListener("click", () => toggleMobileSidebar(false));
document
  .getElementById("sidebar-backdrop")
  .addEventListener("click", () => toggleMobileSidebar(false));

document.querySelectorAll("[data-tip]").forEach((el) => {
  el.addEventListener("mouseenter", () => {
    const sidebar = document.getElementById("sidebar");
    if (window.innerWidth < 768 || !sidebar.classList.contains("sidebar-collapsed"))
      return;
    const tip = document.getElementById("sidebar-tooltip");
    const rect = el.getBoundingClientRect();
    tip.textContent = el.getAttribute("data-tip");
    tip.classList.remove("hidden");
    tip.style.left = `${rect.right + 10}px`;
    tip.style.top = `${rect.top + (rect.height - tip.offsetHeight) / 2}px`;
  });
  el.addEventListener("mouseleave", ocultarTooltipSidebar);
});

const METADADOS_MENUS = {
  extratores: {
    titulo: "Extratores de Catálogo",
    subtitulo:
      "Escolha a empresa, selecione a categoria e clique em Play para atualizar os preços.",
  },
  base: {
    titulo: "Base Salva no Banco",
    subtitulo:
      "Dados consolidados e sincronizados automaticamente pelas execuções.",
  },
  configuracoes: {
    titulo: "Configurações de Extratores",
    subtitulo: "Gerencie empresas, categorias, URLs e robôs extratores.",
  },
};

function mudarMenu(menu) {
  ["extratores", "base", "configuracoes"].forEach((id) => {
    document.getElementById(`view-${id}`).classList.toggle("hidden", id !== menu);
  });

  document.querySelectorAll(".nav-item[data-menu]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.menu === menu);
  });

  document
    .getElementById("header-controles-extrator")
    .classList.toggle("hidden", menu !== "extratores");

  const meta = METADADOS_MENUS[menu];
  if (meta) {
    document.getElementById("titulo-pagina").textContent = meta.titulo;
    document.getElementById("subtitulo-pagina").textContent = meta.subtitulo;
  }

  if (window.innerWidth < 768) {
    toggleMobileSidebar(false);
  }

  if (menu === "base") {
    carregarBaseSalva();
  }
}

document.querySelectorAll(".nav-item[data-menu]").forEach((btn) => {
  btn.addEventListener("click", () => mudarMenu(btn.dataset.menu));
});

document.getElementById("btn-atalho-config").addEventListener("click", () => {
  mudarMenu("configuracoes");
  document.getElementById("ext-categoria").focus();
});

// ============================================================================
// CARREGAMENTO DE EXTRATORES & SELETOR EMPRESA / CATEGORIA
// ============================================================================

async function carregarExtratores(selecionarId = null) {
  try {
    const data = await apiFetch("/api/extratores");
    estado.extratores = data.extratores || [];
    estado.robos = data.robos || [];

    renderizarConfiguracoes();

    if (estado.extratores.length === 0) {
      estado.empresaAtiva = "";
      estado.extratorAtivoId = null;
      renderizarSeletoresExtrator();
      setStatus("Nenhum extrator cadastrado. Crie um em Configurações.");
      return;
    }

    const alvo =
      estado.extratores.find((e) => e.id === selecionarId) ||
      estado.extratores.find((e) => e.id === estado.extratorAtivoId) ||
      estado.extratores[0];

    estado.empresaAtiva = alvo.empresa;
    renderizarSeletoresExtrator();
    await selecionarExtrator(alvo.id);
  } catch (err) {
    setStatus(`Erro ao carregar extratores: ${err.message}`);
  }
}

function obterEmpresasUnicas() {
  return Array.from(
    new Set(estado.extratores.map((e) => e.empresa).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, "pt-BR"));
}

function renderizarSeletoresExtrator() {
  const empresas = obterEmpresasUnicas();

  if (empresas.length === 0) {
    setDropdownOptions(
      "dd-empresa-ativa",
      [{ value: "", label: "Nenhuma empresa" }],
      ""
    );
    document.getElementById("barra-categorias").innerHTML = "";
    document.getElementById("btn-play").disabled = true;
    return;
  }

  if (!empresas.includes(estado.empresaAtiva)) {
    estado.empresaAtiva = empresas[0];
  }

  const opcoesEmpresa = empresas.map((emp) => {
    const qtdCats = estado.extratores.filter((e) => e.empresa === emp).length;
    return { value: emp, label: emp, meta: `${qtdCats} cat.` };
  });

  setDropdownOptions("dd-empresa-ativa", opcoesEmpresa, estado.empresaAtiva);
  renderizarAbasCategorias();
}

function renderizarAbasCategorias() {
  const barraCats = document.getElementById("barra-categorias");
  const catsDaEmpresa = estado.extratores.filter(
    (e) => e.empresa === estado.empresaAtiva
  );

  barraCats.innerHTML = catsDaEmpresa
    .map((cat) => {
      const ativo = cat.id === estado.extratorAtivoId ? "active" : "";
      const badge =
        cat.total_itens > 0
          ? `<span class="tab-cat-badge">${cat.total_itens}</span>`
          : "";
      return `
        <button type="button" class="tab-cat ${ativo}" data-cat-id="${cat.id}">
          <span>${escaparHtml(cat.categoria)}</span>
          ${badge}
        </button>
      `;
    })
    .join("");

  barraCats.querySelectorAll("[data-cat-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (estado.executando) return;
      selecionarExtrator(Number(btn.dataset.catId));
    });
  });
}

async function selecionarExtrator(id) {
  const ext = estado.extratores.find((e) => e.id === id);
  if (!ext) return;

  estado.extratorAtivoId = ext.id;
  estado.empresaAtiva = ext.empresa;
  estado.filtros.marca = "";
  renderizarSeletoresExtrator();

  document.getElementById("btn-play").disabled = false;

  setStatus(`Carregando ${ext.empresa} — ${ext.categoria}...`);
  try {
    const data = await apiFetch(`/api/salvar-extracao?extrator_id=${ext.id}`);
    estado.itensAtuais = data.items || [];
    atualizarDropdownMarcas(estado.itensAtuais, "dd-filtro-marca", "");
    renderizarTabelaItens();

    if (estado.itensAtuais.length > 0) {
      setStatus(
        `${estado.itensAtuais.length} itens salvos (última verificação: ${formatarData(
          ext.ultimo_run_em
        )}).`
      );
    } else {
      setStatus(`Pronto. Clique em Play para extrair ${ext.categoria}.`);
    }
  } catch {
    estado.itensAtuais = [];
    renderizarTabelaItens();
    setStatus(`Pronto para executar Play.`);
  }
}

// ============================================================================
// PLAY: EXTRAI EM LOTES (SEM ESTOURAR SUBREQUESTS) E ATUALIZA APENAS DIFERENÇAS
// ============================================================================

document.getElementById("btn-play").addEventListener("click", async () => {
  const ext = estado.extratores.find((e) => e.id === estado.extratorAtivoId);
  if (!ext || estado.executando) return;

  const cep = document.getElementById("input-cep").value;

  estado.executando = true;
  estado.cancelarExecucao = false;
  estado.itensAtuais = [];

  document.getElementById("btn-play").classList.add("hidden");
  document.getElementById("btn-parar").classList.remove("hidden");
  document.getElementById("btn-baixar-csv").disabled = true;

  atualizarDropdownMarcas([], "dd-filtro-marca", "");
  renderizarTabelaItens();

  const vistos = new Set();
  let pagina = 1;
  let inicio = 0;
  const limite = 8;
  const maxPaginas = 60;
  let coletaCompleta = false;

  try {
    while (pagina <= maxPaginas) {
      if (estado.cancelarExecucao) {
        setStatus(`Coleta interrompida (${estado.itensAtuais.length} itens lidos).`);
        break;
      }

      setStatus(
        `Extraindo página ${pagina} (lote ${inicio + 1}–${inicio + limite}) — ${
          estado.itensAtuais.length
        } itens coletados...`
      );

      const res = await apiFetch("/api/rodar-extrator", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          robo: ext.robo,
          url: ext.url,
          cep,
          pagina,
          inicio,
          limite,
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

      atualizarDropdownMarcas(
        estado.itensAtuais,
        "dd-filtro-marca",
        estado.filtros.marca
      );
      renderizarTabelaItens();

      // Continua nos próximos itens da mesma página antes de mudar de página
      if (res.proximo_inicio !== null && res.proximo_inicio !== undefined) {
        inicio = Number(res.proximo_inicio);
        continue;
      }

      if (!res.tem_mais || (inicio === 0 && adicionados === 0)) {
        coletaCompleta = true;
        break;
      }

      pagina++;
      inicio = 0;
    }

    // Sincroniza no banco APENAS itens novos ou com diferenças nos campos monitorados
    if (estado.itensAtuais.length > 0) {
      setStatus(
        `Comparando ${estado.itensAtuais.length} itens com o banco para atualizar apenas diferenças...`
      );

      const syncRes = await apiFetch("/api/salvar-extracao", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          extrator_id: ext.id,
          empresa: ext.empresa,
          categoria: ext.categoria,
          cep,
          completo: coletaCompleta && !estado.cancelarExecucao,
          items: estado.itensAtuais,
        }),
      });

      ext.total_itens = syncRes.total_atual;
      ext.ultimo_run_em = syncRes.atualizado_em;
      renderizarAbasCategorias();
      renderizarConfiguracoes();

      setStatus(
        `Concluído: ${syncRes.total_atual} itens • ${syncRes.atualizados} atualizados, ${syncRes.inseridos} novos, ${syncRes.inalterados} sem alteração.`
      );
    }
  } catch (err) {
    setStatus(`Erro na execução: ${err.message}`);
  } finally {
    estado.executando = false;
    document.getElementById("btn-play").classList.remove("hidden");
    document.getElementById("btn-parar").classList.add("hidden");
    document.getElementById("btn-baixar-csv").disabled =
      estado.itensAtuais.length === 0;
  }
});

document.getElementById("btn-parar").addEventListener("click", () => {
  estado.cancelarExecucao = true;
});

// ============================================================================
// DOWNLOAD CSV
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
  gerarDownloadCsv(
    itensComMeta,
    `${slug}_${new Date().toISOString().slice(0, 10)}.csv`
  );
});

// ============================================================================
// FILTROS & TABELA (EXTRATORES)
// ============================================================================

function atualizarDropdownMarcas(items, dropdownId, valorSelecionado) {
  const contagem = new Map();
  for (const it of items) {
    const marca = String(it.marca || "").trim();
    if (marca) {
      contagem.set(marca, (contagem.get(marca) || 0) + 1);
    }
  }

  const ordenadas = Array.from(contagem.entries()).sort((a, b) =>
    a[0].localeCompare(b[0], "pt-BR")
  );

  const opcoes = [
    { value: "", label: "Todas as marcas", meta: String(items.length) },
    ...ordenadas.map(([marca, qtd]) => ({
      value: marca,
      label: marca,
      meta: String(qtd),
    })),
  ];

  setDropdownOptions(dropdownId, opcoes, valorSelecionado);
}

function renderizarTabelaItens() {
  const tbody = document.getElementById("tabela-itens");
  document.getElementById("btn-baixar-csv").disabled =
    estado.itensAtuais.length === 0;

  const termo = document.getElementById("filtro-busca").value.trim().toLowerCase();
  const marcaFiltro = estado.filtros.marca;
  const estoqueFiltro = estado.filtros.estoque;

  const filtrados = estado.itensAtuais.filter((it) => {
    if (marcaFiltro && String(it.marca || "").trim() !== marcaFiltro) return false;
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
      : `${filtrados.length} de ${estado.itensAtuais.length} itens`;

  if (filtrados.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" class="empty-row">
          ${
            estado.itensAtuais.length === 0
              ? 'Nenhum item carregado. Clique em <strong>Play</strong> para extrair.'
              : "Nenhum produto encontrado para o filtro aplicado."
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
        ? `<a class="item-link" href="${escaparHtml(it.link)}" target="_blank" rel="noopener">${desc}</a>`
        : `<span class="item-link">${desc}</span>`;

      const freteCls = it.frete_valor === 0 ? "num frete-free" : "num";

      return `
        <tr>
          <td class="mono-cell">${escaparHtml(it.sku || "—")}</td>
          <td class="mono-cell">${escaparHtml(it.ean || "—")}</td>
          <td>${nomeHtml}</td>
          <td>${escaparHtml(it.marca || "—")}</td>
          <td class="num price-highlight">${formatarPreco(it.preco_avista)}</td>
          <td class="num">
            ${formatarPreco(it.preco_parcelado)}
            ${
              it.parcelas_texto
                ? `<span class="sub-note">${escaparHtml(it.parcelas_texto)}</span>`
                : ""
            }
          </td>
          <td class="${freteCls}">
            ${formatarFrete(it.frete_valor)}
            ${
              it.frete_transportadora
                ? `<span class="sub-note">${escaparHtml(it.frete_transportadora)}</span>`
                : ""
            }
          </td>
          <td>${escaparHtml(it.frete_prazo || "—")}</td>
          <td>
            ${
              it.em_estoque
                ? `<span class="status-badge in-stock">Em estoque</span>`
                : `<span class="status-badge out-stock">Indisponível</span>`
            }
          </td>
        </tr>
      `;
    })
    .join("");
}

document.getElementById("filtro-busca").addEventListener("input", renderizarTabelaItens);

// ============================================================================
// TELA 2: BASE SALVA NO BANCO
// ============================================================================

async function carregarBaseSalva() {
  const tbody = document.getElementById("tabela-banco");
  tbody.innerHTML = `<tr><td colspan="10" class="empty-row">Carregando registros salvos...</td></tr>`;

  try {
    const data = await apiFetch("/api/salvar-extracao?todos=true");
    estado.itensBanco = data.items || [];

    const empresas = Array.from(
      new Set(estado.itensBanco.map((i) => i.empresa).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, "pt-BR"));

    setDropdownOptions(
      "dd-banco-empresa",
      [
        {
          value: "",
          label: "Todas as empresas",
          meta: String(estado.itensBanco.length),
        },
        ...empresas.map((emp) => ({
          value: emp,
          label: emp,
          meta: String(
            estado.itensBanco.filter((x) => x.empresa === emp).length
          ),
        })),
      ],
      estado.filtros.bancoEmpresa
    );

    atualizarDropdownMarcas(
      estado.itensBanco,
      "dd-banco-marca",
      estado.filtros.bancoMarca
    );
    renderizarTabelaBanco();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-row">${escaparHtml(
      err.message
    )}</td></tr>`;
  }
}

function obterItensBancoFiltrados() {
  const busca = document.getElementById("banco-busca").value.trim().toLowerCase();
  const empFiltro = estado.filtros.bancoEmpresa;
  const marcaFiltro = estado.filtros.bancoMarca;

  return estado.itensBanco.filter((it) => {
    if (empFiltro && it.empresa !== empFiltro) return false;
    if (marcaFiltro && it.marca !== marcaFiltro) return false;
    if (busca) {
      const alvo =
        `${it.sku} ${it.ean} ${it.descricao} ${it.marca} ${it.categoria}`.toLowerCase();
      if (!alvo.includes(busca)) return false;
    }
    return true;
  });
}

function renderizarTabelaBanco() {
  const tbody = document.getElementById("tabela-banco");
  const filtrados = obterItensBancoFiltrados();

  document.getElementById(
    "banco-contador"
  ).textContent = `${filtrados.length} registros`;
  document.getElementById("btn-csv-banco").disabled = filtrados.length === 0;

  if (filtrados.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-row">Nenhum registro encontrado na base salva.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtrados
    .map((it) => {
      const desc = escaparHtml(it.descricao);
      const nomeHtml = it.link
        ? `<a class="item-link" href="${escaparHtml(it.link)}" target="_blank" rel="noopener">${desc}</a>`
        : desc;

      return `
        <tr>
          <td><strong>${escaparHtml(it.empresa)}</strong></td>
          <td>${escaparHtml(it.categoria)}</td>
          <td class="mono-cell">${escaparHtml(it.sku || "—")}</td>
          <td class="mono-cell">${escaparHtml(it.ean || "—")}</td>
          <td>${nomeHtml}</td>
          <td>${escaparHtml(it.marca || "—")}</td>
          <td class="num price-highlight">${formatarPreco(it.preco_avista)}</td>
          <td class="num">${formatarPreco(it.preco_parcelado)}</td>
          <td class="num">${formatarFrete(it.frete_valor)}</td>
          <td>${formatarData(it.atualizado_em)}</td>
        </tr>
      `;
    })
    .join("");
}

document.getElementById("banco-busca").addEventListener("input", renderizarTabelaBanco);
document
  .getElementById("btn-recarregar-banco")
  .addEventListener("click", carregarBaseSalva);
document.getElementById("btn-csv-banco").addEventListener("click", () => {
  const filtrados = obterItensBancoFiltrados();
  gerarDownloadCsv(
    filtrados,
    `base_salva_${new Date().toISOString().slice(0, 10)}.csv`
  );
});

// ============================================================================
// TELA 3: CONFIGURAÇÕES
// ============================================================================

function renderizarConfiguracoes() {
  const opcoesRobo = estado.robos.map((r) => ({
    value: r.id,
    label: r.nome,
    meta: `${r.id}.ts`,
  }));

  if (
    estado.robos.length > 0 &&
    !estado.robos.some((r) => r.id === estado.filtros.roboConfig)
  ) {
    estado.filtros.roboConfig = estado.robos[0].id;
  }

  setDropdownOptions("dd-ext-robo", opcoesRobo, estado.filtros.roboConfig);
  atualizarAjudaRobo();

  document.getElementById("lista-robos-sistema").innerHTML = estado.robos
    .map(
      (r) => `
      <div class="robot-item">
        <div class="robot-item-head">
          <strong>${escaparHtml(r.nome)}</strong>
          <span class="mono-pill">${escaparHtml(r.id)}.ts</span>
        </div>
        <p>${escaparHtml(r.descricao)}</p>
      </div>
    `
    )
    .join("");

  const empresas = obterEmpresasUnicas();
  document.getElementById("datalist-empresas").innerHTML = empresas
    .map((emp) => `<option value="${escaparHtml(emp)}"></option>`)
    .join("");

  const chipsEl = document.getElementById("chips-empresas");
  chipsEl.innerHTML = empresas
    .map(
      (emp) =>
        `<button type="button" class="company-chip" data-fill-emp="${escaparHtml(
          emp
        )}">${escaparHtml(emp)}</button>`
    )
    .join("");

  chipsEl.querySelectorAll("[data-fill-emp]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("ext-empresa").value =
        btn.getAttribute("data-fill-emp");
      document.getElementById("ext-categoria").focus();
    });
  });

  document.getElementById(
    "config-total-badge"
  ).textContent = `${estado.extratores.length} cadastrados`;

  const container = document.getElementById("lista-config-extratores");
  if (estado.extratores.length === 0) {
    container.innerHTML = `<div class="empty-row">Nenhum extrator cadastrado ainda.</div>`;
    return;
  }

  const porEmpresa = new Map();
  for (const ext of estado.extratores) {
    if (!porEmpresa.has(ext.empresa)) porEmpresa.set(ext.empresa, []);
    porEmpresa.get(ext.empresa).push(ext);
  }

  const html = [];
  for (const [empresa, lista] of porEmpresa.entries()) {
    const rowsHtml = lista
      .map(
        (ext) => `
        <div class="config-cat-row">
          <div class="config-cat-info">
            <div class="config-cat-title">
              <span>${escaparHtml(ext.categoria)}</span>
              <span class="mono-pill">robô: ${escaparHtml(ext.robo)}</span>
              ${
                ext.total_itens > 0
                  ? `<span class="tab-cat-badge">${ext.total_itens} itens</span>`
                  : ""
              }
            </div>
            <span class="config-cat-url" title="${escaparHtml(ext.url)}">${escaparHtml(
          ext.url
        )}</span>
          </div>
          <div class="config-cat-actions">
            <button type="button" class="icon-action-btn" data-cfg-open="${ext.id}">
              <i class="fas fa-play"></i> Abrir
            </button>
            <button type="button" class="icon-action-btn" data-cfg-edit="${ext.id}">
              <i class="fas fa-pen"></i> Editar
            </button>
            <button type="button" class="icon-action-btn del" data-cfg-del="${ext.id}">
              <i class="fas fa-trash"></i>
            </button>
          </div>
        </div>
      `
      )
      .join("");

    html.push(`
      <div class="config-company-block">
        <div class="config-company-header">
          <strong>${escaparHtml(empresa)}</strong>
          <span class="mono-pill">${lista.length} categoria(s)</span>
        </div>
        <div>${rowsHtml}</div>
      </div>
    `);
  }

  container.innerHTML = html.join("");

  container.querySelectorAll("[data-cfg-open]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = Number(btn.dataset.cfgOpen);
      mudarMenu("extratores");
      await selecionarExtrator(id);
    });
  });

  container.querySelectorAll("[data-cfg-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const ext = estado.extratores.find(
        (x) => x.id === Number(btn.dataset.cfgEdit)
      );
      if (!ext) return;
      document.getElementById("form-config-titulo").textContent = "Editar Extrator";
      document.getElementById("btn-cancelar-edicao").classList.remove("hidden");
      document.getElementById("ext-id").value = ext.id;
      document.getElementById("ext-empresa").value = ext.empresa;
      document.getElementById("ext-categoria").value = ext.categoria;
      document.getElementById("ext-url").value = ext.url;
      estado.filtros.roboConfig = ext.robo;
      setDropdownValue("dd-ext-robo", ext.robo, false);
      atualizarAjudaRobo();
      document.getElementById("ext-empresa").focus();
    });
  });

  container.querySelectorAll("[data-cfg-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = Number(btn.dataset.cfgDel);
      const ext = estado.extratores.find((x) => x.id === id);
      if (!ext) return;
      if (!confirm(`Remover "${ext.categoria}" de "${ext.empresa}"?`)) return;

      try {
        await apiFetch(`/api/extratores?id=${id}`, { method: "DELETE" });
        if (estado.extratorAtivoId === id) {
          estado.extratorAtivoId = null;
        }
        await carregarExtratores();
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

function atualizarAjudaRobo() {
  const robo = estado.robos.find((r) => r.id === estado.filtros.roboConfig);
  document.getElementById("ext-robo-desc").textContent = robo
    ? robo.descricao
    : "";
}

function resetarFormularioExtrator() {
  document.getElementById("form-config-titulo").textContent = "Novo Extrator";
  document.getElementById("btn-cancelar-edicao").classList.add("hidden");
  document.getElementById("ext-id").value = "";
  document.getElementById("ext-empresa").value = "";
  document.getElementById("ext-categoria").value = "";
  document.getElementById("ext-url").value = "";
  const roboPadrao = estado.robos[0]?.id || "climario";
  estado.filtros.roboConfig = roboPadrao;
  setDropdownValue("dd-ext-robo", roboPadrao, false);
  atualizarAjudaRobo();
}

document
  .getElementById("btn-cancelar-edicao")
  .addEventListener("click", resetarFormularioExtrator);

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
        robo: estado.filtros.roboConfig,
      }),
    });

    resetarFormularioExtrator();
    await carregarExtratores(res.extrator?.id || null);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
  }
});

// Inicialização
carregarExtratores();
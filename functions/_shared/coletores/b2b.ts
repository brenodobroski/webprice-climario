export interface EnvB2B {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  LEVEROS_EMAIL?: string;
  LEVEROS_SENHA?: string;
  CENTRALAR_EMAIL?: string;
  CENTRALAR_SENHA?: string;
}

export interface EstoqueArmazemItem {
  cd: string;
  razaoSocial: string;
  codigo: string;
  estoque: number;
  estoqueEmpenhado: number;
  estoqueDisponivel: number;
}

export interface ProdutoB2B {
  portal: "leveros" | "centralar";
  id: string;
  sku: string;
  ean: string;
  marca: string;
  nome: string;
  status: string;
  disponivel: boolean;
  estoqueTotal: number;
  estoqueCds: EstoqueArmazemItem[];
  precoDe: number | null;
  precoPor: number | null;
  precoVista: number | null;
  parcelasSemJuros: number | null;
  valorParcelaSemJuros: number | null;
  parcelasMaximas: number | null;
  valorParcelaMaxima: number | null;
  valorTotalParcelado: number | null;
  url: string;
  coletadoEm: string;
}

export interface OpcoesBuscaB2B {
  termoOriginal?: string;
  ean?: string;
  maxPaginas?: number;
  apenasDisponiveis?: boolean;
}

interface SessaoArmazenada {
  portal: string;
  cookie: string;
  token?: string;
  atualizado_em?: string;
}

interface LeverosParcelaRaw {
  parcelas: number;
  valorParcela: number;
  valorTotal: number;
  taxa: number;
  exibirTaxa?: boolean;
}

interface LeverosArmazemRaw {
  razaoSocial?: string;
  codigo?: string;
  idTipoEstoque?: number;
  estoque?: number;
  estoqueEmpenhado?: number;
  estoqueDisponivel?: number;
}

interface LeverosProdutoRaw {
  id: number;
  sku: string;
  qrcode?: string;
  nome: string;
  adicionalNome?: string;
  estoque?: number;
  estoqueMarketplace?: number;
  estoqueArmazem?: Record<string, LeverosArmazemRaw>;
  status?: string;
  marca?: {
    id?: number;
    nome?: string;
  };
  precos?: {
    de?: number;
    por?: number;
    vista?: number;
    descontoVista?: number;
    parcelamento?: LeverosParcelaRaw[];
  };
  url?: string;
}

interface LeverosBuscaResponse {
  estrutura?: {
    nivel?: string;
  };
  conteudo?: {
    busca?: {
      texto?: string;
    };
    produtos?: LeverosProdutoRaw[];
  };
}

const LEVEROS_BASE_URL = "https://www.vendas.leveros.com.br";
const USER_AGENT_PADRAO =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// ============================================================================
// PERSISTÊNCIA DE SESSÃO B2B NO SUPABASE (SCHEMA: webprice)
// ============================================================================

async function lerSessaoSupabase(
  env: EnvB2B,
  portal: "leveros" | "centralar"
): Promise<SessaoArmazenada | null> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;

  const url = `${env.SUPABASE_URL}/rest/v1/sessoes_b2b?portal=eq.${encodeURIComponent(
    portal
  )}&select=portal,cookie,token,atualizado_em&limit=1`;

  const resp = await fetch(url, {
    method: "GET",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Accept-Profile": "webprice",
      Accept: "application/json",
    },
  });

  if (!resp.ok) return null;
  const rows = (await resp.json()) as SessaoArmazenada[];
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

export async function salvarSessaoSupabase(
  env: EnvB2B,
  sessao: SessaoArmazenada
): Promise<void> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return;

  const url = `${env.SUPABASE_URL}/rest/v1/sessoes_b2b?on_conflict=portal`;
  await fetch(url, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Profile": "webprice",
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify({
      portal: sessao.portal,
      cookie: sessao.cookie,
      token: sessao.token || "",
      atualizado_em: new Date().toISOString(),
    }),
  });
}

function extrairCookiesResposta(headers: Headers): string {
  const headersComGetSetCookie = headers as Headers & {
    getSetCookie?: () => string[];
  };

  if (typeof headersComGetSetCookie.getSetCookie === "function") {
    const lista = headersComGetSetCookie.getSetCookie();
    if (lista.length > 0) {
      return lista.map((c) => c.split(";")[0].trim()).join("; ");
    }
  }

  const raw = headers.get("set-cookie");
  if (!raw) return "";

  return raw
    .split(/,(?=\s*[a-zA-Z0-9_-]+=)/)
    .map((parte) => parte.split(";")[0].trim())
    .filter(Boolean)
    .join("; ");
}

// ============================================================================
// AUTENTICAÇÃO E PARSER - LEVEROS INTEGRA (UAPPI / WAPSTORE)
// ============================================================================

export async function renovarSessaoLeveros(
  env: EnvB2B,
  credenciaisOverride?: { email?: string; senha?: string; cookieManual?: string }
): Promise<SessaoArmazenada> {
  if (credenciaisOverride?.cookieManual) {
    const manual: SessaoArmazenada = {
      portal: "leveros",
      cookie: credenciaisOverride.cookieManual.trim(),
      atualizado_em: new Date().toISOString(),
    };
    await salvarSessaoSupabase(env, manual);
    return manual;
  }

  const email = credenciaisOverride?.email || env.LEVEROS_EMAIL || "";
  const senha = credenciaisOverride?.senha || env.LEVEROS_SENHA || "";

  if (!email || !senha) {
    throw new Error(
      "Credenciais LEVEROS_EMAIL / LEVEROS_SENHA ausentes para renovar sessão B2B."
    );
  }

  const resp = await fetch(`${LEVEROS_BASE_URL}/api/v2/front/checkout/login`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "app-token": "wapstore",
      origin: LEVEROS_BASE_URL,
      referer: `${LEVEROS_BASE_URL}/`,
      "user-agent": USER_AGENT_PADRAO,
    },
    body: JSON.stringify({ email, senha }),
  });

  const cookie = extrairCookiesResposta(resp.headers);
  let token = "";

  try {
    const body = (await resp.json()) as Record<string, unknown>;
    if (typeof body?.token === "string") token = body.token;
    if (!token && typeof body?.sessao === "string") token = body.sessao;
  } catch {
    // Algumas respostas da Wapstore retornam apenas Set-Cookie sem corpo JSON
  }

  if (!resp.ok && !cookie && !token) {
    throw new Error(`Falha no login Leveros Integra: HTTP ${resp.status}`);
  }

  const novaSessao: SessaoArmazenada = {
    portal: "leveros",
    cookie,
    token,
    atualizado_em: new Date().toISOString(),
  };

  await salvarSessaoSupabase(env, novaSessao);
  return novaSessao;
}

function parseProdutoLeveros(
  raw: LeverosProdutoRaw,
  eanReferencia = ""
): ProdutoB2B {
  const precos = raw.precos || {};
  const parcelas = Array.isArray(precos.parcelamento)
    ? precos.parcelamento
    : [];

  const parcelasSemJuros = parcelas.filter((p) => Number(p.taxa) === 0);
  const melhorSemJuros =
    parcelasSemJuros.length > 0
      ? parcelasSemJuros[parcelasSemJuros.length - 1]
      : null;

  const ultimaParcela =
    parcelas.length > 0 ? parcelas[parcelas.length - 1] : null;

  const armazensMap = raw.estoqueArmazem || {};
  const estoqueCds: EstoqueArmazemItem[] = Object.entries(armazensMap).map(
    ([cd, info]) => ({
      cd,
      razaoSocial: info.razaoSocial || "",
      codigo: info.codigo || "",
      estoque: Number(info.estoque ?? 0),
      estoqueEmpenhado: Number(info.estoqueEmpenhado ?? 0),
      estoqueDisponivel: Number(info.estoqueDisponivel ?? info.estoque ?? 0),
    })
  );

  const estoqueTotal = Number(raw.estoque ?? 0);
  const status = String(raw.status || "").toLowerCase();
  const disponivel = status === "disponivel" && estoqueTotal > 0;

  return {
    portal: "leveros",
    id: String(raw.id),
    sku: String(raw.sku || ""),
    ean: eanReferencia,
    marca: raw.marca?.nome || "",
    nome: raw.nome || "",
    status: raw.status || "indisponivel",
    disponivel,
    estoqueTotal,
    estoqueCds,
    precoDe: typeof precos.de === "number" ? precos.de : null,
    precoPor: typeof precos.por === "number" ? precos.por : null,
    precoVista: typeof precos.vista === "number" ? precos.vista : null,
    parcelasSemJuros: melhorSemJuros ? melhorSemJuros.parcelas : null,
    valorParcelaSemJuros: melhorSemJuros ? melhorSemJuros.valorParcela : null,
    parcelasMaximas: ultimaParcela ? ultimaParcela.parcelas : null,
    valorParcelaMaxima: ultimaParcela ? ultimaParcela.valorParcela : null,
    valorTotalParcelado: ultimaParcela ? ultimaParcela.valorTotal : null,
    url: raw.url || "",
    coletadoEm: new Date().toISOString(),
  };
}

async function requisitarPaginaLeveros(
  termo: string,
  pagina: number,
  sessao: SessaoArmazenada | null
): Promise<Response> {
  const url = `${LEVEROS_BASE_URL}/api/v2/front/url/product/listing/search?busca=${encodeURIComponent(
    termo
  )}&pagina=${pagina}`;

  const headers: Record<string, string> = {
    accept: "application/json",
    "app-token": "wapstore",
    origin: LEVEROS_BASE_URL,
    referer: `${LEVEROS_BASE_URL}/busca?busca=${encodeURIComponent(termo)}`,
    "user-agent": USER_AGENT_PADRAO,
  };

  if (sessao?.cookie) {
    headers.cookie = sessao.cookie;
  }
  if (sessao?.token) {
    headers.authorization = `Bearer ${sessao.token}`;
  }

  return fetch(url, { method: "GET", headers });
}

export async function buscarLeverosIntegra(
  env: EnvB2B,
  termoBusca: string,
  opcoes: OpcoesBuscaB2B = {}
): Promise<ProdutoB2B[]> {
  const termo = termoBusca.trim();
  if (!termo) return [];

  const maxPaginas = opcoes.maxPaginas ?? 20;
  const eanRef = opcoes.ean || (/^\d{8,14}$/.test(termo) ? termo : "");

  let sessao = await lerSessaoSupabase(env, "leveros");
  if (!sessao && env.LEVEROS_EMAIL && env.LEVEROS_SENHA) {
    sessao = await renovarSessaoLeveros(env);
  }

  const idsVistos = new Set<number>();
  const resultados: ProdutoB2B[] = [];
  let pagina = 1;
  let tentouRenovar = false;

  while (pagina <= maxPaginas) {
    let resp = await requisitarPaginaLeveros(termo, pagina, sessao);

    if ((resp.status === 401 || resp.status === 403) && !tentouRenovar) {
      tentouRenovar = true;
      sessao = await renovarSessaoLeveros(env);
      resp = await requisitarPaginaLeveros(termo, pagina, sessao);
    }

    if (!resp.ok) {
      throw new Error(
        `Erro na API Leveros Integra (página ${pagina}): HTTP ${resp.status}`
      );
    }

    const json = (await resp.json()) as LeverosBuscaResponse;
    const produtos = json?.conteudo?.produtos || [];

    if (produtos.length === 0) {
      break;
    }

    let novosNaPagina = 0;
    for (const item of produtos) {
      if (!idsVistos.has(item.id)) {
        idsVistos.add(item.id);
        novosNaPagina++;

        const parsed = parseProdutoLeveros(item, eanRef);
        if (!opcoes.apenasDisponiveis || parsed.disponivel) {
          resultados.push(parsed);
        }
      }
    }

    // Encerra se a API repetir a mesma página ao ultrapassar o limite
    if (novosNaPagina === 0) {
      break;
    }

    pagina++;
  }

  return resultados;
}

// ============================================================================
// COLETOR - PARCEIRO CENTRAL AR (B2B)
// ============================================================================

export async function buscarCentralAr(
  env: EnvB2B,
  termoBusca: string,
  opcoes: OpcoesBuscaB2B = {}
): Promise<ProdutoB2B[]> {
  const termo = termoBusca.trim();
  if (!termo) return [];

  const sessao = await lerSessaoSupabase(env, "centralar");
  const eanRef = opcoes.ean || (/^\d{8,14}$/.test(termo) ? termo : "");

  const headers: Record<string, string> = {
    accept: "application/json, text/plain, */*",
    "user-agent": USER_AGENT_PADRAO,
  };

  if (sessao?.cookie) {
    headers.cookie = sessao.cookie;
  }
  if (sessao?.token) {
    headers.authorization = `Bearer ${sessao.token}`;
  }

  const url = `https://parceiro.centralar.com.br/api/catalog/search?q=${encodeURIComponent(
    termo
  )}`;

  const resp = await fetch(url, { method: "GET", headers });
  if (!resp.ok) {
    return [];
  }

  const payload = (await resp.json()) as {
    items?: Array<Record<string, unknown>>;
    produtos?: Array<Record<string, unknown>>;
  };

  const lista = payload.items || payload.produtos || [];
  const resultados: ProdutoB2B[] = [];

  for (const item of lista) {
    const precoVista = Number(item.precoVista ?? item.price ?? 0) || null;
    const precoDe = Number(item.precoDe ?? item.listPrice ?? precoVista ?? 0) || null;
    const estoqueTotal = Number(item.estoque ?? item.stock ?? 0);
    const disponivel = estoqueTotal > 0;

    if (opcoes.apenasDisponiveis && !disponivel) continue;

    resultados.push({
      portal: "centralar",
      id: String(item.id ?? item.sku ?? ""),
      sku: String(item.sku ?? item.id ?? ""),
      ean: String(item.ean ?? eanRef),
      marca: String(item.marca ?? item.brand ?? ""),
      nome: String(item.nome ?? item.name ?? ""),
      status: disponivel ? "disponivel" : "indisponivel",
      disponivel,
      estoqueTotal,
      estoqueCds: [],
      precoDe,
      precoPor: precoVista,
      precoVista,
      parcelasSemJuros: null,
      valorParcelaSemJuros: null,
      parcelasMaximas: null,
      valorParcelaMaxima: null,
      valorTotalParcelado: null,
      url: String(item.url ?? ""),
      coletadoEm: new Date().toISOString(),
    });
  }

  return resultados;
}

// ============================================================================
// ORQUESTRADOR CONSOLIDADO DOS PORTAIS B2B
// ============================================================================

export async function coletarPortaisB2B(
  env: EnvB2B,
  termoBusca: string,
  opcoes: OpcoesBuscaB2B = {}
): Promise<{
  resultados: ProdutoB2B[];
  erros: Array<{ portal: string; mensagem: string }>;
}> {
  const [leverosRes, centralArRes] = await Promise.allSettled([
    buscarLeverosIntegra(env, termoBusca, opcoes),
    buscarCentralAr(env, termoBusca, opcoes),
  ]);

  const resultados: ProdutoB2B[] = [];
  const erros: Array<{ portal: string; mensagem: string }> = [];

  if (leverosRes.status === "fulfilled") {
    resultados.push(...leverosRes.value);
  } else {
    erros.push({
      portal: "leveros",
      mensagem:
        leverosRes.reason instanceof Error
          ? leverosRes.reason.message
          : String(leverosRes.reason),
    });
  }

  if (centralArRes.status === "fulfilled") {
    resultados.push(...centralArRes.value);
  } else {
    erros.push({
      portal: "centralar",
      mensagem:
        centralArRes.reason instanceof Error
          ? centralArRes.reason.message
          : String(centralArRes.reason),
    });
  }

  return { resultados, erros };
}
import { Env, sbFetch } from "../supabase";
import { CanalRecord, DEFAULT_HEADERS, ResultadoColeta } from "./vtex";

interface EnvCompleto extends Env {
  LEVEROS_EMAIL?: string;
  LEVEROS_SENHA?: string;
  CENTRALAR_EMAIL?: string;
  CENTRALAR_SENHA?: string;
}

interface SessaoB2BRecord {
  canal_id: number;
  cookies_json: Record<string, string> | string | null;
  headers_json: Record<string, string> | null;
  valido: boolean;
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

interface ResultadoAuth {
  sessao: SessaoB2BRecord | null;
  motivoFalha?: string;
}

const LEVEROS_BASE_URL = "https://www.vendas.leveros.com.br";

function montarCookieHeader(
  cookiesJson: Record<string, string> | string | null | undefined
): string {
  if (!cookiesJson) return "";
  if (typeof cookiesJson === "string") return cookiesJson.trim();

  return Object.entries(cookiesJson)
    .filter(
      ([k, v]) =>
        k && v !== undefined && v !== null && String(v).trim() !== ""
    )
    .map(([k, v]) => `${k.trim()}=${String(v).trim()}`)
    .join("; ");
}

function montarHeadersExtras(
  headersJson: Record<string, string> | null | undefined
): Record<string, string> {
  if (!headersJson || typeof headersJson !== "object") return {};

  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headersJson)) {
    if (k && v !== undefined && v !== null && String(v).trim() !== "") {
      out[k] = String(v).trim();
    }
  }
  return out;
}

function extrairCookiesSetCookie(headers: Headers): Record<string, string> {
  const cookies: Record<string, string> = {};
  const headersExt = headers as Headers & { getSetCookie?: () => string[] };

  const lista =
    typeof headersExt.getSetCookie === "function"
      ? headersExt.getSetCookie()
      : (headers.get("set-cookie") || "").split(/,(?=\s*[a-zA-Z0-9_-]+=)/);

  for (const item of lista) {
    const par = item.split(";")[0]?.trim();
    const idx = par ? par.indexOf("=") : -1;
    if (idx > 0) {
      const nome = par.slice(0, idx).trim();
      const valor = par.slice(idx + 1).trim();
      if (nome) cookies[nome] = valor;
    }
  }

  return cookies;
}

function extrairTokenUappi(
  headers: Headers,
  body: any
): { token: string; headerName: string } {
  const headerCandidatos = ["authorization", "token", "session", "sessao"];
  for (const h of headerCandidatos) {
    const val = headers.get(h);
    if (val && val.trim()) {
      return {
        token: val.trim(),
        headerName: h === "authorization" ? "Authorization" : h,
      };
    }
  }

  if (body && typeof body === "object") {
    const candidatos = [
      body.token,
      body.sessao,
      body.session,
      body.access_token,
      body.hash,
      body.cliente?.token,
      body.cliente?.sessao,
      body.cliente?.hash,
      body.dados?.token,
      body.dados?.sessao,
      body.conteudo?.token,
    ];

    for (const c of candidatos) {
      if (typeof c === "string" && c.trim()) {
        const limpo = c.trim();
        return {
          token: limpo.startsWith("Bearer ") ? limpo : `Bearer ${limpo}`,
          headerName: "Authorization",
        };
      }
    }
  }

  return { token: "", headerName: "" };
}

async function lerSessaoB2B(
  env: Env,
  canalId: number
): Promise<SessaoB2BRecord | null> {
  try {
    const rows = await sbFetch<SessaoB2BRecord[]>(
      env,
      `sessoes_b2b?canal_id=eq.${canalId}&select=canal_id,cookies_json,headers_json,valido,atualizado_em&limit=1`
    );
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
  } catch {
    return null;
  }
}

async function salvarSessaoB2B(
  env: Env,
  canalId: number,
  cookiesJson: Record<string, string>,
  headersJson: Record<string, string>,
  valido: boolean
): Promise<void> {
  try {
    await sbFetch(env, "sessoes_b2b?on_conflict=canal_id", {
      method: "POST",
      prefer: "resolution=merge-duplicates",
      body: {
        canal_id: canalId,
        cookies_json: cookiesJson,
        headers_json: headersJson,
        valido,
        atualizado_em: new Date().toISOString(),
      },
    });
  } catch {
    // Evita interromper a consulta se a gravação no banco falhar
  }
}

async function invalidarSessaoB2B(env: Env, canalId: number): Promise<void> {
  try {
    await sbFetch(env, `sessoes_b2b?canal_id=eq.${canalId}`, {
      method: "PATCH",
      body: {
        valido: false,
        atualizado_em: new Date().toISOString(),
      },
    });
  } catch {
    // Ignora erro ao invalidar sessão
  }
}

function resultadoErro(canal: CanalRecord, erro: string): ResultadoColeta {
  return {
    canal_id: canal.id,
    canal_slug: canal.slug,
    preco_avista: null,
    preco_parcelado: null,
    em_estoque: false,
    id_interno_site: null,
    url_produto: null,
    erro,
  };
}

// ============================================================================
// LEVEROS INTEGRA (API UAPPI / WAPSTORE)
// ============================================================================

async function autenticarLeveros(
  env: EnvCompleto,
  canalId: number
): Promise<ResultadoAuth> {
  const email = (env.LEVEROS_B2B_USER || env.LEVEROS_EMAIL || "").trim();
  const senha = (env.LEVEROS_B2B_PASS || env.LEVEROS_SENHA || "").trim();

  if (!email || !senha) {
    return {
      sessao: null,
      motivoFalha:
        "LEVEROS_B2B_USER/PASS ausentes no Cloudflare (ou salve cookie em SESSÕES B2B)",
    };
  }

  // 1. Abre a página inicial antes para obter PHPSESSID e cookies do WAF
  let cookiesIniciais: Record<string, string> = {};
  try {
    const homeRes = await fetch(`${LEVEROS_BASE_URL}/`, {
      method: "GET",
      headers: {
        ...DEFAULT_HEADERS,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Upgrade-Insecure-Requests": "1",
      },
      signal: AbortSignal.timeout(10000),
    });
    cookiesIniciais = extrairCookiesSetCookie(homeRes.headers);
  } catch {
    // Segue para tentativa de login mesmo se o warm-up oscilar
  }

  const cookieInicialHeader = montarCookieHeader(cookiesIniciais);
  const loginHeaders: Record<string, string> = {
    ...DEFAULT_HEADERS,
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
    "app-token": "wapstore",
    "X-Requested-With": "XMLHttpRequest",
    Origin: LEVEROS_BASE_URL,
    Referer: `${LEVEROS_BASE_URL}/`,
  };

  if (cookieInicialHeader) {
    loginHeaders["Cookie"] = cookieInicialHeader;
  }

  // 2. Envia credenciais usando a sessão inicial
  let res: Response;
  try {
    res = await fetch(`${LEVEROS_BASE_URL}/api/v2/front/checkout/login`, {
      method: "POST",
      headers: loginHeaders,
      body: JSON.stringify({ email, senha }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err: any) {
    return {
      sessao: null,
      motivoFalha: `Falha de rede no login Leveros: ${err?.message || "timeout"}`,
    };
  }

  const rawText = await res.text();
  let data: any = null;
  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const ehHtml = rawText.trim().startsWith("<");
    const detalheApi = ehHtml
      ? "Bloqueado pelo firewall (WAF) da Leveros"
      : data?.mensagem ||
        data?.message ||
        data?.erro ||
        data?.error ||
        rawText.slice(0, 100).replace(/\s+/g, " ");
    return {
      sessao: null,
      motivoFalha: `Login Leveros HTTP ${res.status}${detalheApi ? `: ${detalheApi}` : ""}`,
    };
  }

  const cookiesLogin = extrairCookiesSetCookie(res.headers);
  const cookiesJson = { ...cookiesIniciais, ...cookiesLogin };
  const { token, headerName } = extrairTokenUappi(res.headers, data);
  const headersJson: Record<string, string> = {};

  if (token && headerName) {
    headersJson[headerName] = token;
  }

  if (
    Object.keys(cookiesJson).length === 0 &&
    Object.keys(headersJson).length === 0
  ) {
    const chavesBody =
      data && typeof data === "object"
        ? Object.keys(data).join(",")
        : "sem-json";
    return {
      sessao: null,
      motivoFalha: `Login Leveros HTTP 200 sem cookie/token (chaves: ${chavesBody})`,
    };
  }

  await salvarSessaoB2B(env, canalId, cookiesJson, headersJson, true);

  return {
    sessao: {
      canal_id: canalId,
      cookies_json: cookiesJson,
      headers_json: headersJson,
      valido: true,
      atualizado_em: new Date().toISOString(),
    },
  };
}

async function requisitarBuscaLeveros(
  baseUrl: string,
  termo: string,
  sessao: SessaoB2BRecord
): Promise<Response> {
  const cookieHeader = montarCookieHeader(sessao.cookies_json);
  const extras = montarHeadersExtras(sessao.headers_json);

  const headers: Record<string, string> = {
    ...DEFAULT_HEADERS,
    Accept: "application/json",
    "app-token": "wapstore",
    Origin: baseUrl,
    Referer: `${baseUrl}/busca?busca=${encodeURIComponent(termo)}`,
    ...extras,
  };

  if (cookieHeader) {
    headers["Cookie"] = cookieHeader;
  }

  const url = `${baseUrl}/api/v2/front/url/product/listing/search?busca=${encodeURIComponent(
    termo
  )}&pagina=1`;

  return fetch(url, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(10000),
  });
}

function parseProdutoLeveros(
  canal: CanalRecord,
  baseUrl: string,
  prod: LeverosProdutoRaw
): ResultadoColeta {
  const precos = prod.precos || {};
  const precoVista =
    typeof precos.vista === "number" && precos.vista > 0
      ? precos.vista
      : typeof precos.por === "number" && precos.por > 0
        ? precos.por
        : null;

  const precoParcelado =
    typeof precos.por === "number" && precos.por > 0
      ? precos.por
      : precoVista;

  const estoqueTotal = Number(prod.estoque ?? 0);
  const status = String(prod.status || "").toLowerCase();
  const emEstoque = status === "disponivel" && estoqueTotal > 0;

  const urlProduto = prod.url
    ? prod.url.startsWith("http")
      ? prod.url
      : `${baseUrl}${prod.url.startsWith("/") ? "" : "/"}${prod.url}`
    : null;

  return {
    canal_id: canal.id,
    canal_slug: canal.slug,
    preco_avista: precoVista,
    preco_parcelado: precoParcelado,
    em_estoque: emEstoque,
    id_interno_site: prod.id ? String(prod.id) : prod.sku || null,
    url_produto: urlProduto,
    produto_info: {
      descricao: String(prod.nome || "").trim(),
      marca: String(prod.marca?.nome || "").trim(),
      categoria: "",
    },
  };
}

async function coletarLeverosB2B(
  env: EnvCompleto,
  canal: CanalRecord,
  ean: string
): Promise<ResultadoColeta> {
  const baseUrl = (canal.url_base || LEVEROS_BASE_URL).replace(/\/$/, "");

  try {
    let sessao = await lerSessaoB2B(env, canal.id);

    if (!sessao || !sessao.valido) {
      const auth = await autenticarLeveros(env, canal.id);
      if (!auth.sessao) {
        return resultadoErro(
          canal,
          auth.motivoFalha || "Sessão B2B expirada ou não configurada"
        );
      }
      sessao = auth.sessao;
    }

    let res = await requisitarBuscaLeveros(baseUrl, ean, sessao);

    if (res.status === 401 || res.status === 403) {
      await invalidarSessaoB2B(env, canal.id);
      const auth = await autenticarLeveros(env, canal.id);
      if (!auth.sessao) {
        return resultadoErro(
          canal,
          auth.motivoFalha ||
            `Busca Leveros HTTP ${res.status} (sessão expirada)`
        );
      }
      res = await requisitarBuscaLeveros(baseUrl, ean, auth.sessao);
    }

    if (!res.ok) {
      return resultadoErro(canal, `HTTP ${res.status} na busca Leveros Integra`);
    }

    const data = (await res.json()) as LeverosBuscaResponse;
    const produtos = data?.conteudo?.produtos || [];

    if (!Array.isArray(produtos) || produtos.length === 0) {
      return resultadoErro(canal, "EAN não encontrado na Leveros Integra");
    }

    const exato =
      produtos.find(
        (p) =>
          String(p.sku).trim() === ean || String(p.qrcode || "").trim() === ean
      ) || produtos[0];

    return parseProdutoLeveros(canal, baseUrl, exato);
  } catch (err: any) {
    return resultadoErro(canal, err?.message || "Falha na coleta Leveros B2B");
  }
}

// ============================================================================
// PARCEIRO CENTRAL AR (B2B)
// ============================================================================

async function coletarCentralArB2B(
  env: EnvCompleto,
  canal: CanalRecord,
  ean: string
): Promise<ResultadoColeta> {
  const baseUrl = (
    canal.url_base || "https://parceiro.centralar.com.br"
  ).replace(/\/$/, "");

  try {
    const sessao = await lerSessaoB2B(env, canal.id);
    if (!sessao) {
      return resultadoErro(
        canal,
        "Nenhuma sessão salva em SESSÕES B2B para Central Ar"
      );
    }
    if (!sessao.valido) {
      return resultadoErro(
        canal,
        "Sessão Central Ar marcada como expirada — renove em SESSÕES B2B"
      );
    }

    const cookieHeader = montarCookieHeader(sessao.cookies_json);
    const extras = montarHeadersExtras(sessao.headers_json);

    const headers: Record<string, string> = {
      ...DEFAULT_HEADERS,
      ...extras,
    };
    if (cookieHeader) {
      headers["Cookie"] = cookieHeader;
    }

    const endpoints = [
      `${baseUrl}/api/catalog_system/pub/products/search?fq=alternateIds_Ean:${encodeURIComponent(
        ean
      )}`,
      `${baseUrl}/api/catalog/search?q=${encodeURIComponent(ean)}`,
    ];

    for (const url of endpoints) {
      const res = await fetch(url, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(10000),
      });

      if (res.status === 401 || res.status === 403) {
        await invalidarSessaoB2B(env, canal.id);
        return resultadoErro(
          canal,
          `Central Ar HTTP ${res.status} — renove o cookie em SESSÕES B2B`
        );
      }

      if (!res.ok) continue;

      const payload: any = await res.json();

      if (Array.isArray(payload) && payload.length > 0) {
        const prod = payload[0];
        const item =
          prod.items?.find((it: any) => String(it.ean).trim() === ean) ||
          prod.items?.[0];
        const seller =
          item?.sellers?.find((s: any) => s.sellerDefault) ||
          item?.sellers?.[0];
        const offer = seller?.commertialOffer || {};

        const spot = Number(offer.spotPrice || 0);
        const price = Number(offer.Price || 0);
        const precoParcelado = price > 0 ? price : null;
        const precoAvista = spot > 0 ? spot : precoParcelado;
        const emEstoque = Number(offer.AvailableQuantity || 0) > 0;

        return {
          canal_id: canal.id,
          canal_slug: canal.slug,
          preco_avista: precoAvista,
          preco_parcelado: precoParcelado,
          em_estoque: emEstoque,
          id_interno_site: item?.itemId ? String(item.itemId) : null,
          url_produto: prod.link
            ? prod.link.startsWith("http")
              ? prod.link
              : `${baseUrl}${prod.link}`
            : null,
          produto_info: {
            descricao: String(prod.productName || "").trim(),
            marca: String(prod.brand || "").trim(),
            categoria: "",
          },
        };
      }

      const lista = payload?.items || payload?.produtos;
      if (Array.isArray(lista) && lista.length > 0) {
        const item = lista[0];
        const precoVista = Number(item.precoVista ?? item.price ?? 0) || null;
        const precoParcelado =
          Number(item.precoParcelado ?? item.listPrice ?? precoVista ?? 0) ||
          null;
        const estoque = Number(item.estoque ?? item.stock ?? 0);

        return {
          canal_id: canal.id,
          canal_slug: canal.slug,
          preco_avista: precoVista,
          preco_parcelado: precoParcelado,
          em_estoque: estoque > 0,
          id_interno_site: String(item.id ?? item.sku ?? ""),
          url_produto: item.url ? String(item.url) : null,
          produto_info: {
            descricao: String(item.nome ?? item.name ?? "").trim(),
            marca: String(item.marca ?? item.brand ?? "").trim(),
            categoria: "",
          },
        };
      }
    }

    return resultadoErro(canal, "EAN não encontrado no Parceiro Central Ar");
  } catch (err: any) {
    return resultadoErro(
      canal,
      err?.message || "Falha na coleta Parceiro Central Ar"
    );
  }
}

// ============================================================================
// ENTRYPOINT EXPORTADO PARA functions/api/buscar-ean.ts
// ============================================================================

export async function coletarCanalB2B(
  env: Env,
  canal: CanalRecord,
  ean: string,
  _cep: string
): Promise<ResultadoColeta> {
  const slug = String(canal.slug || "").toLowerCase();

  if (slug.includes("leveros")) {
    return coletarLeverosB2B(env as EnvCompleto, canal, ean);
  }

  if (slug.includes("centralar") || slug.includes("central_ar")) {
    return coletarCentralArB2B(env as EnvCompleto, canal, ean);
  }

  return resultadoErro(
    canal,
    `Coletor B2B não configurado para o canal: ${canal.slug}`
  );
}
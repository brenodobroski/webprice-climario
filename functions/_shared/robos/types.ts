export interface ItemExtraido {
  sku: string;
  ean: string;
  descricao: string;
  marca: string;
  categoria: string;
  preco_avista: number | null;
  preco_parcelado: number | null;
  parcelas_texto: string;
  frete_valor: number | null;
  frete_prazo: string;
  frete_transportadora: string;
  em_estoque: boolean;
  link: string;
  seller_id?: string;
}

export interface ContextoExecucaoRobo {
  url: string;
  cep: string;
  pagina: number;
}

export interface ResultadoPaginaRobo {
  pagina: number;
  total_api: number | null;
  tem_mais: boolean;
  items: ItemExtraido[];
}

export interface DefinicaoRobo {
  id: string;
  nome: string;
  descricao: string;
  executarPagina: (ctx: ContextoExecucaoRobo) => Promise<ResultadoPaginaRobo>;
}
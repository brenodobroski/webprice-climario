import { DefinicaoRobo } from "./types";
import { roboClimario } from "./climario";

const REGISTRO_ROBOS: Record<string, DefinicaoRobo> = {
  [roboClimario.id]: roboClimario,
};

export function obterRobo(id: string): DefinicaoRobo | null {
  const chave = String(id || "").trim().toLowerCase();
  return REGISTRO_ROBOS[chave] || null;
}

export function listarRobos(): Array<{
  id: string;
  nome: string;
  descricao: string;
}> {
  return Object.values(REGISTRO_ROBOS).map((r) => ({
    id: r.id,
    nome: r.nome,
    descricao: r.descricao,
  }));
}
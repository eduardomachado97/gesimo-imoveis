//Despesas que abatem do que o locador recebe, na Prestação de Contas e no registro do repasse:
//ALUGUEL − COMISSÃO − DESPESAS = REPASSE. Funções PURAS (sem Prisma nem rede), usadas pela prestação por imóvel
//e pela do grupo.
//
//Regras (decididas com o usuário em 03/12/2026):
// - entram todas as despesas, menos o ALUGUEL (é o crédito) e o ACRESCIMO (cobrado direto do locatário);
// - vêm marcadas por padrão as do mês que estão PAGAS e os DESCONTOS do mês (mesmo em aberto); o usuário pode
//   marcar e desmarcar qualquer uma;
// - num imóvel com vários donos, a despesa é dividida pela posse, a não ser que tenha um proprietário
//   responsável (aí vale cheia, só para ele);
// - a comissão da imobiliária continua sendo calculada só sobre o aluguel.
import { mesDeCompetencia } from '../../despesas/utils/competencia-despesa';
import { descricaoDeDespesaComTipo } from '../../../common/utils/descricao-de-despesa';
import type { ResultadoRepasse } from './calcular-repasse';

export interface ItemDoLocador {
    idDespesa: string;
    tipo: string;
    descricao: string;
    //Quanto abate do repasse (positivo), já na parte DESTE locador
    valor: number;
    status: string;
    dataPagamento: string | null; // "AAAA-MM-DD"
    competencia: string; // "AAAA-MM"
    //Da competência escolhida. Os demais são itens ainda em aberto de outros meses.
    doMes: boolean;
    marcadoPorPadrao: boolean;
}

//Escolhas do usuário no modal. Tudo omitido = padrão: aluguel, comissão e as despesas marcadas por padrão.
export interface SelecaoDaPrestacao {
    incluirAluguel?: boolean;
    incluirComissao?: boolean;
    idsDespesas?: string[];
}

export interface RepasseComItens {
    valorBruto: number;
    valorComissao: number;
    //Soma das despesas escolhidas (abatem do repasse)
    valorDespesas: number;
    valorLiquido: number;
    pendente: boolean;
    incluirAluguel: boolean;
    incluirComissao: boolean;
}

const arredondar = (valor: number) => Math.round(valor * 100) / 100;

const abateDoLocador = (tipo: string) => tipo !== 'ALUGUEL' && tipo !== 'ACRESCIMO';

/**
 * Despesas que podem abater do repasse deste locador no mês: as da competência (em qualquer status) e as ainda em
 * aberto de outros meses.
 *
 * @param despesas despesas do contrato
 * @param percentualParticipacao posse deste locador (para as despesas sem proprietário responsável)
 */
export function listarItensDoLocador(despesas: any[], idLocador: string, percentualParticipacao: number, anoMes: string): ItemDoLocador[] {
    return despesas
        .filter((despesa) => abateDoLocador(despesa.tipo))
        .filter((despesa) => !despesa.idLocadorDestino || String(despesa.idLocadorDestino) === idLocador)
        .map((despesa) => {
            const competencia = mesDeCompetencia(despesa);
            const doMes = competencia === anoMes;

            return {
                idDespesa: String(despesa.id),
                tipo: despesa.tipo,
                descricao: descricaoDeDespesaComTipo(despesa.descricao, despesa.tipo),
                valor: despesa.idLocadorDestino ? Number(despesa.valor) : arredondar((Number(despesa.valor) * percentualParticipacao) / 100),
                status: despesa.status,
                dataPagamento: despesa.dataPagamento ? new Date(despesa.dataPagamento).toISOString().slice(0, 10) : null,
                competencia,
                doMes,
                marcadoPorPadrao: doMes && (despesa.status === 'PAGA' || despesa.tipo === 'DESCONTO'),
            };
        })
        .filter((item) => item.doMes || item.status === 'EM_ABERTO')
        .sort((a, b) => a.competencia.localeCompare(b.competencia) || a.descricao.localeCompare(b.descricao));
}

/**
 * Despesas que entram. Sem escolha explícita, as marcadas por padrão.
 *
 * @throws Error se um id escolhido não está entre os itens disponíveis (de outro locador, contrato ou já fora da lista)
 */
export function selecionarItens(disponiveis: ItemDoLocador[], idsDespesas?: string[]): ItemDoLocador[] {
    if (idsDespesas === undefined) return disponiveis.filter((item) => item.marcadoPorPadrao);

    const idsDisponiveis = new Set(disponiveis.map((item) => item.idDespesa));
    const idsInvalidos = idsDespesas.filter((id) => !idsDisponiveis.has(id));
    if (idsInvalidos.length > 0) {
        throw new Error(`As despesas ${idsInvalidos.join(', ')} não podem entrar nesta prestação de contas.`);
    }

    return disponiveis.filter((item) => idsDespesas.includes(item.idDespesa));
}

//Aplica a seleção ao repasse do aluguel. Aluguel incluído e ainda não pago deixa o líquido pendente (zerado), como
//sempre; sem o aluguel, o líquido é só o que foi escolhido (negativo quando há despesas).
export function aplicarSelecao(repasse: ResultadoRepasse, itens: ItemDoLocador[], selecao: SelecaoDaPrestacao = {}): RepasseComItens {
    const incluirAluguel = selecao.incluirAluguel ?? true;
    const incluirComissao = selecao.incluirComissao ?? true;

    const valorBruto = incluirAluguel ? repasse.valorBruto : 0;
    const valorComissao = incluirComissao ? repasse.valorComissao : 0;
    const valorDespesas = arredondar(itens.reduce((soma, item) => soma + item.valor, 0));
    const pendente = incluirAluguel && repasse.pendente;

    return {
        valorBruto,
        valorComissao,
        valorDespesas,
        valorLiquido: pendente ? 0 : arredondar(valorBruto - valorComissao - valorDespesas),
        pendente,
        incluirAluguel,
        incluirComissao,
    };
}

//Lê a seleção vinda da URL. "idsDespesas" ausente = padrão; presente e vazio = nenhuma despesa.
export function lerSelecaoDaConsulta(consulta: { idsDespesas?: string; incluirAluguel?: string; incluirComissao?: string }): SelecaoDaPrestacao {
    return {
        ...(consulta.idsDespesas !== undefined && { idsDespesas: consulta.idsDespesas.split(',').filter(Boolean) }),
        ...(consulta.incluirAluguel !== undefined && { incluirAluguel: consulta.incluirAluguel !== 'false' }),
        ...(consulta.incluirComissao !== undefined && { incluirComissao: consulta.incluirComissao !== 'false' }),
    };
}

import { mesDeCompetencia } from '../../despesas/utils/competencia-despesa';

export interface AluguelDoMes {
    valorAluguelBase: number;
    //Nome da despesa de aluguel usada (ex.: "ALUGUEL DEZEMBRO"); null quando não há despesa e vale o contrato
    descricaoAluguel: string | null;
}

/**
 * Define o valor e o nome da linha de aluguel de um contrato numa competência.
 *
 * Fonte de verdade: a despesa de ALUGUEL lançada para a competência (é o que foi combinado e o que o usuário
 * vê marcado no modal) — não o valor do contrato, que pode ter sido digitado errado ou ainda não refletir um
 * acerto. Sem despesa de aluguel do mês, cai no valor do contrato.
 *
 * Exceção: se a própria geração aplicou um REAJUSTE a este contrato, vale o valor novo do contrato — a despesa
 * pode ter sido lançada (pelo robô) antes do reajuste e estar com o valor antigo. O nome da linha continua o da
 * despesa. Com mais de uma despesa de aluguel no mês (lançamento duplicado), vale a lançada por último.
 *
 * Compartilhada pela memória de cálculo por imóvel e pela do grupo: a regra é uma só.
 */
export function escolherAluguelDoMes(
    despesasDoContrato: Array<{ id: string | number | bigint; tipo: string; descricao: string; valor: number; competencia?: Date | null; dataVencimento: Date }>,
    mesDaMemoria: string, // AAAA-MM
    valorDoContrato: number,
    reajusteAplicadoNestaGeracao: boolean,
): AluguelDoMes {
    const alugueisDoMes = despesasDoContrato.filter(
        (despesa) => despesa.tipo === 'ALUGUEL' && mesDeCompetencia(despesa) === mesDaMemoria,
    );

    if (alugueisDoMes.length === 0) {
        return { valorAluguelBase: valorDoContrato, descricaoAluguel: null };
    }

    const despesaDoAluguel = alugueisDoMes.reduce((maisRecente, atual) =>
        BigInt(atual.id) > BigInt(maisRecente.id) ? atual : maisRecente,
    );

    return {
        valorAluguelBase: reajusteAplicadoNestaGeracao ? valorDoContrato : Number(despesaDoAluguel.valor),
        descricaoAluguel: despesaDoAluguel.descricao,
    };
}

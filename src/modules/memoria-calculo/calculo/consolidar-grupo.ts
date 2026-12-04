//Consolidação PURA da memória de cálculo de um GRUPO de imóveis: soma, por locador, o que ele recebe em todos os
//contratos do grupo (essa soma é a base do IRRF, que é progressivo e vale sobre o total do mês) e calcula o
//depósito único do locatário. Sem rede e sem gravação, como montar-rateio.ts, de que reaproveita as regras.
//
//Cada BLOCO é um contrato do grupo: um contrato de um imóvel só, ou um contrato compartilhado por várias lojas
//(aluguel único, um bloco só). Os proprietários do bloco decidem como o aluguel e as despesas dele são divididas,
//só como demonstrativo — o locatário deposita o total inteiro de uma vez.

import {
    AjusteManualParaRateio,
    DespesaExtraParaRateio,
    DetalheExtraItem,
    ItemRateio,
    ProprietarioRateio,
    calcularTotalDoDeposito,
    montarRateio,
} from './montar-rateio';

export interface DespesaDoGrupo extends DespesaExtraParaRateio {
    //Loja a que a despesa pertence; null = despesa do contrato inteiro
    idImovel: number | null;
}

export interface BlocoDoGrupo {
    idContrato: string;
    proprietarios: ProprietarioRateio[];
    aluguelBase: number;
    despesas: DespesaDoGrupo[];
    //Abatimentos/acréscimos lançados para este contrato/loja (dividem-se pelos donos do bloco)
    ajustes: AjusteManualParaRateio[];
}

export interface ConsolidacaoDoGrupo {
    itens: ItemRateio[];
    totalAPagar: number;
}

const arredondar = (valor: number) => Math.round(valor * 100) / 100;

interface Acumulado {
    valorAluguel: number;
    valorReembolsos: number;
    valorDescontos: number;
    detalhesExtras: DetalheExtraItem[];
}

/**
 * @param blocos um por contrato do grupo
 * @param ajustesDoGrupo abatimentos/acréscimos do "grupo todo": divididos entre os locadores pela fatia de cada um
 *   no aluguel total do grupo (com os mesmos donos em todas as lojas, é o percentual de posse deles)
 */
export function consolidarGrupo(blocos: BlocoDoGrupo[], ajustesDoGrupo: AjusteManualParaRateio[] = []): ConsolidacaoDoGrupo {
    const acumuladoPorLocador = new Map<string, Acumulado>();

    const somar = (idLocador: string, parcial: Pick<ItemRateio, 'valorAluguel' | 'valorReembolsos' | 'valorDescontos' | 'detalhesExtras'>) => {
        const atual = acumuladoPorLocador.get(idLocador) ?? { valorAluguel: 0, valorReembolsos: 0, valorDescontos: 0, detalhesExtras: [] };

        atual.valorAluguel += parcial.valorAluguel;
        atual.valorReembolsos += parcial.valorReembolsos;
        atual.valorDescontos += parcial.valorDescontos;
        atual.detalhesExtras.push(...parcial.detalhesExtras);
        acumuladoPorLocador.set(idLocador, atual);
    };

    for (const bloco of blocos) {
        for (const parcial of montarRateio(bloco.proprietarios, bloco.aluguelBase, bloco.despesas, bloco.ajustes)) {
            somar(parcial.idLocador, parcial);
        }
    }

    const aluguelTotalDoGrupo = blocos.reduce((soma, bloco) => soma + bloco.aluguelBase, 0);

    if (ajustesDoGrupo.length > 0) {
        const idsDosLocadores = [...acumuladoPorLocador.keys()];
        const donosPelaFatiaDoAluguel: ProprietarioRateio[] = idsDosLocadores.map((idLocador) => ({
            idLocador,
            //Sem aluguel nenhum (não deveria ocorrer: contrato exige valor positivo), divide por igual em vez de dividir por zero
            percentualParticipacao:
                aluguelTotalDoGrupo > 0
                    ? (acumuladoPorLocador.get(idLocador)!.valorAluguel / aluguelTotalDoGrupo) * 100
                    : 100 / idsDosLocadores.length,
        }));

        for (const parcial of montarRateio(donosPelaFatiaDoAluguel, 0, [], ajustesDoGrupo)) {
            somar(parcial.idLocador, parcial);
        }
    }

    const itens: ItemRateio[] = [...acumuladoPorLocador.entries()].map(([idLocador, acumulado]) => {
        const valorAluguel = arredondar(acumulado.valorAluguel);
        const valorDescontos = arredondar(acumulado.valorDescontos);

        return {
            idLocador,
            percentualParticipacao: aluguelTotalDoGrupo > 0 ? arredondar((valorAluguel / aluguelTotalDoGrupo) * 100) : 0,
            valorAluguel,
            valorReembolsos: arredondar(acumulado.valorReembolsos),
            valorDescontos,
            //Reembolsos não são renda; só o aluguel menos os abatimentos entra na base do IRRF
            baseCalculoIrrf: Math.max(0, arredondar(valorAluguel - valorDescontos)),
            detalhesExtras: acumulado.detalhesExtras,
        };
    });

    //Total calculado dos valores CHEIOS (nunca somando as partes rateadas): centavos de arredondamento por
    //locador jamais podem alterar o que o locatário deposita
    const totalAPagar = calcularTotalDoDeposito(
        aluguelTotalDoGrupo,
        blocos.flatMap((bloco) => bloco.despesas),
        [...blocos.flatMap((bloco) => bloco.ajustes), ...ajustesDoGrupo],
    );

    return { itens, totalAPagar };
}

// Função PURA: as 12 linhas mensais do Informe de Rendimentos de um GRUPO, somando todos os contratos do grupo
// em que o locador recebe. Diferente do informe por imóvel (um contrato por mês), aqui o mesmo mês pode ter
// vários contratos pagos, e o imposto é UM só por mês: a tabela do IRRF é progressiva, então vale sobre a soma
// do que o locador recebeu naquele mês em todas as lojas (por isso o imposto chega pronto, calculado por quem
// chama, e não é somado contrato a contrato).

import { LinhaMensalInforme } from './montar-linhas-anuais';

export interface ItemMensalDoGrupo {
    idContrato: string;
    mes: number; // 1-12
    valorAluguel: number; // fatia do locador no aluguel deste contrato neste mês
    baseCalculoIrrf: number; // rendimento tributável deste contrato neste mês
}

const arredondar = (valor: number) => Math.round(valor * 100) / 100;

/**
 * @param itens um por contrato e mês com aluguel confirmado como pago, já filtrado para o ano
 * @param comissaoPorContrato comissão (fração, ex.: 0.05) de cada contrato: cada um com a sua
 * @param impostoPorMes IRRF do mês (1-12), calculado sobre a soma das bases do mês; mês ausente = 0
 */
export function montarLinhasAnuaisDoGrupo(
    itens: ItemMensalDoGrupo[],
    comissaoPorContrato: Map<string, number>,
    impostoPorMes: Map<number, number>,
) {
    const linhas: LinhaMensalInforme[] = Array.from({ length: 12 }, (_, indice) => {
        const mes = indice + 1;
        const itensDoMes = itens.filter((item) => item.mes === mes);

        return {
            mes,
            rendimentoBruto: arredondar(itensDoMes.reduce((soma, item) => soma + item.baseCalculoIrrf, 0)),
            valorComissao: arredondar(
                itensDoMes.reduce((soma, item) => soma + item.valorAluguel * (comissaoPorContrato.get(item.idContrato) ?? 0), 0),
            ),
            impostoRetido: arredondar(impostoPorMes.get(mes) ?? 0),
        };
    });

    const totais = linhas.reduce(
        (soma, linha) => ({
            rendimentoBruto: soma.rendimentoBruto + linha.rendimentoBruto,
            valorComissao: soma.valorComissao + linha.valorComissao,
            impostoRetido: soma.impostoRetido + linha.impostoRetido,
        }),
        { rendimentoBruto: 0, valorComissao: 0, impostoRetido: 0 },
    );

    return {
        linhas,
        totais: {
            rendimentoBruto: arredondar(totais.rendimentoBruto),
            valorComissao: arredondar(totais.valorComissao),
            impostoRetido: arredondar(totais.impostoRetido),
        },
    };
}

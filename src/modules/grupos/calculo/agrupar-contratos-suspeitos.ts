export interface ContratoParaDeteccao {
    id: string;
    idLocador: string;
    idLocatario: string;
    valorAluguel: number;
    idsImoveis: number[];
}

/**
 * Procura contratos ATIVOS de UMA loja só que provavelmente são o mesmo contrato lançado em cada loja
 * (mesmo locador, mesmo locatário E o mesmo valor de aluguel): o caso de quem cadastrou as lojas uma a uma
 * antes de existir o contrato compartilhado, e hoje somaria o aluguel em dobro na memória do grupo.
 *
 * O valor entra na comparação porque um contrato copiado em cada loja tem o mesmo valor; sem ele, qualquer
 * grupo com duas lojas do mesmo locatário, cada uma com o seu contrato de verdade, dispararia o aviso. O custo
 * é não sugerir uma duplicata cujo valor foi alterado depois (ex.: reajustada); essa ainda pode ser unificada
 * à mão. É só uma suspeita: quem decide é o usuário. Contrato que já cobre várias lojas nunca entra.
 *
 * @param contratos contratos ativos que cobrem os imóveis do grupo
 * @returns grupos de 2 ou mais contratos suspeitos, cada um ordenado pelo id do contrato (o mais antigo primeiro)
 */
export function agruparContratosSuspeitos<T extends ContratoParaDeteccao>(contratos: T[]): T[][] {
    const contratosPorParte = new Map<string, T[]>();

    for (const contrato of contratos) {
        if (contrato.idsImoveis.length !== 1) continue;

        const chaveDasPartes = `${contrato.idLocador}:${contrato.idLocatario}:${contrato.valorAluguel}`;
        const doMesmoPar = contratosPorParte.get(chaveDasPartes) ?? [];
        doMesmoPar.push(contrato);
        contratosPorParte.set(chaveDasPartes, doMesmoPar);
    }

    return [...contratosPorParte.values()]
        .filter((doMesmoPar) => doMesmoPar.length >= 2)
        .map((doMesmoPar) => [...doMesmoPar].sort((a, b) => Number(BigInt(a.id) - BigInt(b.id))));
}

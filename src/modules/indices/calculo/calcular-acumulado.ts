// Função PURA: sem Prisma, sem I/O — testável isolada (mesmo padrão de calcular-irrf.ts).
//
// Recebe os 12 valores mensais mais recentes de um índice (variação % de cada mês, na ordem
// cronológica, do mais antigo para o mais novo) e compõe a variação ACUMULADA dos 12 meses por
// produtório — não soma simples, para refletir corretamente o efeito composto mês a mês (a mesma
// prática usada pelo IBGE/FGV ao divulgar acumulados de índices de preços).
export function calcularAcumulado12Meses(valoresMensais: number[]): number {
    if (valoresMensais.length !== 12) {
        throw new Error(`São necessários exatamente 12 valores mensais para compor o acumulado; recebidos: ${valoresMensais.length}.`);
    }

    const fatorAcumulado = valoresMensais.reduce((fator, valorMensal) => fator * (1 + valorMensal / 100), 1);

    return Math.round((fatorAcumulado - 1) * 100 * 10000) / 10000;
}

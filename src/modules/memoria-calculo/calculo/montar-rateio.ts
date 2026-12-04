//Funções PURAS da Memória de Cálculo. Não fazem nenhuma chamada de rede nem gravam nada — quem chama
//decide o que fazer com o resultado (inclusive chamar o IRRF depois).
//
//Regra central: o locatário faz UM depósito integral na conta de depósito escolhida, qualquer que seja o número
//de proprietários do imóvel. Por isso o TOTAL do depósito (calcularTotalDoDeposito) nunca depende do
//rateio. O rateio (montarRateio) é só demonstrativo: mostra ao locatário como aquele valor será dividido
//entre os locadores, pelo percentual de posse de cada um, e fornece a base do IRRF de cada locador.

export interface ProprietarioRateio {
    idLocador: string; //BigInt vem como string do restante do sistema
    percentualParticipacao: number;
}

//Despesa extra cobrada nesta memória (IPTU, condomínio, seguro...). Sempre rateada entre os
//proprietários: o valor é cobrado inteiro do locatário no depósito único.
export interface DespesaExtraParaRateio {
    idDespesa: string;
    tipo: string;
    descricao: string;
    valor: number;
}

//Abatimento (DESCONTO) ou acréscimo pontual no total a depositar. Não pertence a nenhum proprietário:
//também é rateado, só para exibição.
export interface AjusteManualParaRateio {
    tipo: 'ACRESCIMO' | 'DESCONTO';
    descricao: string;
    valor: number;
}

export interface DetalheExtraItem {
    origem: 'DESPESA' | 'AJUSTE_MANUAL';
    idDespesa?: string;
    tipo: string;
    descricao: string;
    natureza: 'ACRESCIMO' | 'DESCONTO';
    valor: number;
}

export interface ItemRateio {
    idLocador: string;
    percentualParticipacao: number;
    valorAluguel: number;
    valorReembolsos: number;
    valorDescontos: number;
    //Base sobre a qual o chamador deve calcular o IRRF (aluguel menos descontos; reembolsos não são renda)
    baseCalculoIrrf: number;
    detalhesExtras: DetalheExtraItem[];
}

const arredondar = (valor: number) => Math.round(valor * 100) / 100;

//Total que o locatário deposita: aluguel + despesas extras + acréscimos − abatimentos. Calculado direto
//dos valores cheios, e não somando as partes rateadas, para que arredondamentos de centavos por
//proprietário (ex.: três donos de 33,33%) nunca alterem o valor do depósito.
export function calcularTotalDoDeposito(
    valorAluguelBase: number,
    despesasExtras: DespesaExtraParaRateio[] = [],
    ajustesManuais: AjusteManualParaRateio[] = [],
): number {
    const totalDespesas = despesasExtras.reduce((soma, despesa) => soma + despesa.valor, 0);
    const totalAjustes = ajustesManuais.reduce(
        (soma, ajuste) => soma + (ajuste.tipo === 'DESCONTO' ? -ajuste.valor : ajuste.valor),
        0,
    );

    return arredondar(valorAluguelBase + totalDespesas + totalAjustes);
}

//Divide aluguel, despesas extras e ajustes entre os proprietários pelo percentual de posse (demonstrativo).
export function montarRateio(
    proprietarios: ProprietarioRateio[],
    valorAluguelBase: number,
    despesasExtras: DespesaExtraParaRateio[] = [],
    ajustesManuais: AjusteManualParaRateio[] = [],
): ItemRateio[] {
    return proprietarios.map((proprietario) => {
        const fracao = proprietario.percentualParticipacao / 100;
        const valorAluguel = arredondar(valorAluguelBase * fracao);
        const detalhesExtras: DetalheExtraItem[] = [];
        let valorReembolsos = 0;
        let valorDescontos = 0;

        for (const despesa of despesasExtras) {
            const valorRateado = arredondar(despesa.valor * fracao);

            if (valorRateado > 0) {
                valorReembolsos += valorRateado;
                detalhesExtras.push({
                    origem: 'DESPESA',
                    idDespesa: despesa.idDespesa,
                    tipo: despesa.tipo,
                    descricao: despesa.descricao,
                    natureza: 'ACRESCIMO',
                    valor: valorRateado,
                });
            }
        }

        for (const ajuste of ajustesManuais) {
            const valorRateado = arredondar(ajuste.valor * fracao);

            if (valorRateado <= 0) continue;

            if (ajuste.tipo === 'ACRESCIMO') {
                valorReembolsos += valorRateado;
            } else {
                valorDescontos += valorRateado;
            }
            detalhesExtras.push({
                origem: 'AJUSTE_MANUAL',
                tipo: ajuste.tipo,
                descricao: ajuste.descricao,
                natureza: ajuste.tipo,
                valor: valorRateado,
            });
        }

        valorReembolsos = arredondar(valorReembolsos);
        valorDescontos = arredondar(valorDescontos);

        return {
            idLocador: proprietario.idLocador,
            percentualParticipacao: proprietario.percentualParticipacao,
            valorAluguel,
            valorReembolsos,
            valorDescontos,
            baseCalculoIrrf: Math.max(0, arredondar(valorAluguel - valorDescontos)),
            detalhesExtras,
        };
    });
}

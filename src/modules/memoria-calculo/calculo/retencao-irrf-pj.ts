//Retenção do IRRF quando o LOCATÁRIO é Pessoa Jurídica. Função PURA, no mesmo espírito de montar-rateio.ts.
//
//Regra de negócio (pedido do usuário, 27/11/2026): uma PJ é a fonte pagadora e recolhe o IRRF do locador por conta
//própria; por isso ela deposita só o total JÁ ABATIDO desse imposto. O IR continua sendo calculado e aparece na
//memória, mas nesse caso deixa de ser apenas informativo: reduz o "TOTAL A DEPOSITAR". Com locatário Pessoa Física
//nada muda (o IR segue só informativo, retido no repasse da imobiliária ao locador).

export interface ItemComIrrf {
    valorIrrf: number | null;
    valorAPagar: number;
}

export interface ResultadoDaRetencao<T extends ItemComIrrf> {
    //Mesmos itens, com o IRRF de cada locador abatido do "valorAPagar" dele (para as partes continuarem somando o depósito)
    itens: T[];
    //Soma do IRRF de todos os locadores: o que a PJ retém e recolhe
    valorIrrfRetido: number;
    //Total a depositar já com o IRRF abatido
    totalAPagar: number;
}

const arredondar = (valor: number) => Math.round(valor * 100) / 100;

/**
 * @param totalBruto total do depósito antes do IRRF (aluguel + despesas + acréscimos − abatimentos)
 * @param itens um por locador, com o IRRF já calculado
 * @throws Error se algum locador está sem IRRF calculado (sem tabela de IR vigente): o depósito sairia errado, então
 *   a geração deve ser recusada em vez de assumir "sem retenção"
 */
export function aplicarRetencaoDoLocatarioPj<T extends ItemComIrrf>(totalBruto: number, itens: T[]): ResultadoDaRetencao<T> {
    if (itens.some((item) => item.valorIrrf === null)) {
        throw new Error(
            'O locatário é Pessoa Jurídica e retém o I.R.R.F., mas não há tabela de IR vigente para esta competência. ' +
                'Cadastre a tabela de IR antes de gerar a memória, para o valor a depositar sair correto.',
        );
    }

    const valorIrrfRetido = arredondar(itens.reduce((soma, item) => soma + (item.valorIrrf ?? 0), 0));
    const totalAPagar = arredondar(totalBruto - valorIrrfRetido);

    if (totalAPagar < 0) {
        throw new Error('O I.R.R.F. a reter é maior que o total do depósito. Confira os valores informados.');
    }

    return {
        itens: itens.map((item) => ({ ...item, valorAPagar: arredondar(item.valorAPagar - (item.valorIrrf ?? 0)) })),
        valorIrrfRetido,
        totalAPagar,
    };
}

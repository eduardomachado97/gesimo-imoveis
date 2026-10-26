// Função PURA: sem Prisma, sem I/O — testável isolada (mesmo padrão de calcular-irrf.ts e
// calcular-acumulado.ts). Calcula o repasse de UM locador sobre o aluguel de UM mês, reaproveitando a
// mesma função de rateio já usada na Memória de Cálculo e no fallback do Informe de Rendimentos.
import { montarRateio } from '../../memoria-calculo/calculo/montar-rateio';

export interface ParametrosRepasse {
    valorAluguel: number; // valor cheio do aluguel do mês (antes de ratear entre locadores)
    aluguelPago: boolean; // despesa ALUGUEL do mês/contrato está com status PAGA?
    percentualParticipacao: number; // % de posse deste locador no imóvel (ex.: 100 = 100%)
    comissaoFracao: number; // contrato.comissao, já como FRAÇÃO (0.05 = 5%) — mesma convenção de
    // montar-linhas-anuais.ts ("item.valorAluguel * comissaoPercentual", sem dividir por 100):
    // o front já converte o percentual digitado (ex.: "5") para fração antes de gravar no contrato.
}

export interface ResultadoRepasse {
    valorBruto: number; // fatia deste locador no aluguel (rateio pela % de participação)
    valorComissao: number; // comissão da imobiliária sobre a fatia deste locador
    valorLiquido: number; // valorBruto - valorComissao = o que é efetivamente repassado
    pendente: boolean; // aluguel do mês ainda não confirmado como pago — tudo acima sai zerado
}

const arredondar = (valor: number) => Math.round(valor * 100) / 100;

export function calcularRepasse(parametros: ParametrosRepasse): ResultadoRepasse {
    if (!parametros.aluguelPago) {
        return { valorBruto: 0, valorComissao: 0, valorLiquido: 0, pendente: true };
    }

    //Só este locador entra no rateio: a fatia dos demais proprietários (posse partilhada) não interessa
    //a este recibo, que é endereçado a UM locador específico.
    const [rateio] = montarRateio(
        [{ idLocador: 'locador-do-recibo', percentualParticipacao: parametros.percentualParticipacao }],
        parametros.valorAluguel,
    );

    const valorComissao = arredondar(rateio.valorAluguel * parametros.comissaoFracao);
    const valorLiquido = arredondar(rateio.valorAluguel - valorComissao);

    return { valorBruto: rateio.valorAluguel, valorComissao, valorLiquido, pendente: false };
}

// Função PURA: sem Prisma, sem I/O — testável isolada (mesmo padrão de calcular-repasse.ts, usado no
// recibo do locador). Ao contrário do repasse, aqui não há rateio por percentual de posse: o locatário
// deve o valor CHEIO do aluguel do mês, independentemente de quantos locadores dividem o imóvel.
export interface ParametrosQuitacao {
    valorAluguel: number; // valor cheio do aluguel do mês
    aluguelPago: boolean; // despesa ALUGUEL do mês/contrato está com status PAGA?
}

export interface ResultadoQuitacao {
    valorPago: number; // o que o locatário pagou neste mês (= valorAluguel, se pago; 0 se pendente)
    pendente: boolean; // aluguel do mês ainda não confirmado como pago
}

export function calcularQuitacao(parametros: ParametrosQuitacao): ResultadoQuitacao {
    if (!parametros.aluguelPago) {
        return { valorPago: 0, pendente: true };
    }

    return { valorPago: parametros.valorAluguel, pendente: false };
}

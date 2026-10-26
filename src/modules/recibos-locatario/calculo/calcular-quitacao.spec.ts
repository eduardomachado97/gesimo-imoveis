import { calcularQuitacao } from './calcular-quitacao';

describe('calcularQuitacao', () => {
    it('aluguel pago: valorPago é o valor cheio do aluguel, sem rateio', () => {
        const resultado = calcularQuitacao({ valorAluguel: 1500, aluguelPago: true });

        expect(resultado).toEqual({ valorPago: 1500, pendente: false });
    });

    it('aluguel ainda não pago: tudo zerado e marcado como pendente', () => {
        const resultado = calcularQuitacao({ valorAluguel: 1500, aluguelPago: false });

        expect(resultado).toEqual({ valorPago: 0, pendente: true });
    });
});

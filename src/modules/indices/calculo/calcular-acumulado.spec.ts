import { calcularAcumulado12Meses } from './calcular-acumulado';

describe('calcularAcumulado12Meses', () => {
    it('compõe 12 meses positivos por produtório (não soma simples)', () => {
        const valores = Array(12).fill(1); // 1% ao mês, 12 meses

        const resultado = calcularAcumulado12Meses(valores);

        // (1.01)^12 - 1 ≈ 12.6825% — maior que a soma simples (12%), pelo efeito composto
        expect(resultado).toBeCloseTo(12.6825, 3);
    });

    it('compõe meses positivos e negativos misturados (dados reais do IGP-M)', () => {
        // Set/2025 a Ago/2026 (12 meses), valores reais buscados da API do BCB nesta sessão
        const valores = [0.42, -0.36, 0.27, -0.01, 0.41, -0.73, 0.52, 2.73, 0.84, -0.5, -1.16, -0.22];

        const resultado = calcularAcumulado12Meses(valores);

        expect(resultado).toBeCloseTo(2.1782, 2);
    });

    it('devolve 0 quando todos os meses são 0', () => {
        expect(calcularAcumulado12Meses(Array(12).fill(0))).toBe(0);
    });

    it('arredonda o resultado a 4 casas decimais', () => {
        const resultado = calcularAcumulado12Meses([0.123456, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        expect(resultado.toString().split('.')[1]?.length ?? 0).toBeLessThanOrEqual(4);
    });

    it('rejeita uma lista com menos de 12 valores', () => {
        expect(() => calcularAcumulado12Meses([1, 2, 3])).toThrow('12 valores mensais');
    });

    it('rejeita uma lista com mais de 12 valores', () => {
        expect(() => calcularAcumulado12Meses(Array(13).fill(0))).toThrow('12 valores mensais');
    });
});

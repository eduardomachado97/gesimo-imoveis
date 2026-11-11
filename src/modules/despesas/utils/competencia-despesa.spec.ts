import { mesDeCompetencia } from './competencia-despesa';

describe('mesDeCompetencia', () => {
    it('usa o campo competencia quando informado, mesmo divergindo do mês de vencimento', () => {
        const despesa = { competencia: new Date('2026-06-01T00:00:00.000Z'), dataVencimento: new Date('2026-07-10T00:00:00.000Z') };

        expect(mesDeCompetencia(despesa)).toBe('2026-06');
    });

    it('cai de volta pro mês de dataVencimento quando competencia é null (despesa antiga, anterior a este campo)', () => {
        const despesa = { competencia: null, dataVencimento: new Date('2026-07-10T00:00:00.000Z') };

        expect(mesDeCompetencia(despesa)).toBe('2026-07');
    });

    it('cai de volta pro mês de dataVencimento quando competencia é undefined', () => {
        const despesa = { dataVencimento: new Date('2026-07-10T00:00:00.000Z') };

        expect(mesDeCompetencia(despesa)).toBe('2026-07');
    });
});

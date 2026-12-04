import { calcularTotalDoDeposito, montarRateio } from './montar-rateio';

//Cenário inspirado na planilha de referência (valores fictícios simplificados)
const proprietarios = [
    { idLocador: '1', percentualParticipacao: 60 },
    { idLocador: '2', percentualParticipacao: 40 },
];

describe('montarRateio', () => {
    it('rateia o aluguel pelo percentual de cada proprietário', () => {
        const itens = montarRateio(proprietarios, 10000);

        expect(itens).toHaveLength(2);
        expect(itens[0]).toMatchObject({ idLocador: '1', valorAluguel: 6000, baseCalculoIrrf: 6000 });
        expect(itens[1]).toMatchObject({ idLocador: '2', valorAluguel: 4000, baseCalculoIrrf: 4000 });
    });

    it('rateia toda despesa extra proporcionalmente entre todos os proprietários', () => {
        const itens = montarRateio(proprietarios, 10000, [
            { idDespesa: '1', tipo: 'SEGURO_INCENDIO', descricao: 'Seguro', valor: 500 },
        ]);

        expect(itens[0].valorReembolsos).toBe(300); // 60% de 500
        expect(itens[1].valorReembolsos).toBe(200); // 40% de 500
        // reembolso não é renda: não entra na base do IRRF
        expect(itens[0].baseCalculoIrrf).toBe(6000);
    });

    it('abatimento é rateado entre os proprietários, reduz a base do IRRF e soma em valorDescontos', () => {
        const itens = montarRateio(proprietarios, 10000, [], [
            { tipo: 'DESCONTO', descricao: 'Abatimento por reparo', valor: 500 },
        ]);

        expect(itens[0].valorDescontos).toBe(300);
        expect(itens[0].baseCalculoIrrf).toBe(5700); // 6000 - 300
        expect(itens[1].valorDescontos).toBe(200);
        expect(itens[1].baseCalculoIrrf).toBe(3800); // 4000 - 200
    });

    it('acréscimo manual é rateado como reembolso e não reduz a base do IRRF', () => {
        const itens = montarRateio(proprietarios, 10000, [], [
            { tipo: 'ACRESCIMO', descricao: 'Diferença de mês anterior', valor: 100 },
        ]);

        expect(itens[0].valorReembolsos).toBe(60);
        expect(itens[0].baseCalculoIrrf).toBe(6000);
    });

    it('registra os detalhes de cada item extra aplicado (para auditoria/exibição)', () => {
        const itens = montarRateio(proprietarios, 10000, [
            { idDespesa: '5', tipo: 'IPTU', descricao: 'IPTU', valor: 1000 },
        ], [
            { tipo: 'DESCONTO', descricao: 'Abatimento', valor: 50 },
        ]);

        expect(itens[0].detalhesExtras).toEqual([
            { origem: 'DESPESA', idDespesa: '5', tipo: 'IPTU', descricao: 'IPTU', natureza: 'ACRESCIMO', valor: 600 },
            { origem: 'AJUSTE_MANUAL', tipo: 'DESCONTO', descricao: 'Abatimento', natureza: 'DESCONTO', valor: 30 },
        ]);
        expect(itens[1].detalhesExtras).toHaveLength(2);
    });

    it('não deixa a base do IRRF ficar negativa quando o abatimento é maior que o aluguel', () => {
        const itens = montarRateio(proprietarios, 100, [], [
            { tipo: 'DESCONTO', descricao: 'Abatimento grande', valor: 999 },
        ]);

        expect(itens[0].baseCalculoIrrf).toBe(0);
    });

    it('arredonda para centavos', () => {
        const tres = [
            { idLocador: '1', percentualParticipacao: 33.33 },
            { idLocador: '2', percentualParticipacao: 33.33 },
            { idLocador: '3', percentualParticipacao: 33.34 },
        ];
        const itens = montarRateio(tres, 100);

        expect(itens.map((i) => i.valorAluguel)).toEqual([33.33, 33.33, 33.34]);
    });
});

describe('calcularTotalDoDeposito', () => {
    it('é aluguel + despesas extras (cada despesa uma só vez, não uma por proprietário)', () => {
        const total = calcularTotalDoDeposito(4000, [
            { idDespesa: '1', tipo: 'CONDOMINIO', descricao: 'Condomínio', valor: 1720 },
        ]);

        expect(total).toBe(5720);
    });

    it('abatimento reduz e acréscimo aumenta o total', () => {
        const total = calcularTotalDoDeposito(
            4000,
            [{ idDespesa: '1', tipo: 'CONDOMINIO', descricao: 'Condomínio', valor: 1720 }],
            [
                { tipo: 'DESCONTO', descricao: 'Abatimento', valor: 220 },
                { tipo: 'ACRESCIMO', descricao: 'Multa', valor: 20 },
            ],
        );

        expect(total).toBe(5520);
    });

    it('não depende do rateio: com três donos de 33,33% o total continua exato', () => {
        // somar as partes rateadas daria 33,33 + 33,33 + 33,34 por linha; o depósito é o valor cheio
        const total = calcularTotalDoDeposito(100, [{ idDespesa: '1', tipo: 'OUTRA', descricao: 'X', valor: 10.01 }]);

        expect(total).toBe(110.01);
    });
});

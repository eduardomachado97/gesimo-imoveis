const ROTULOS_DOS_TIPOS_DE_DESPESA: Record<string, string> = {
    ALUGUEL: 'Aluguel',
    CONDOMINIO: 'Condomínio',
    IPTU: 'IPTU',
    TAXA_BOMBEIRO: 'Taxa de Bombeiro',
    SEGURO_INCENDIO: 'Seguro Incêndio',
    MANUTENCAO: 'Manutenção',
    ACRESCIMO: 'Acréscimo',
    DESCONTO: 'Desconto',
};

/**
 * Descrição de uma despesa como aparece na memória de cálculo: "<DESCRIÇÃO> — <Tipo>" quando a despesa
 * é categorizada (ex.: "PARCELA 2/4 — Seguro Incêndio"), para o locatário entender do que se trata.
 * Tipo "OUTRA" (sem categoria) e descrição que já cita o tipo ficam como estão.
 */
export function descricaoDeDespesaComTipo(descricao: string, tipo: string): string {
    const rotulo = ROTULOS_DOS_TIPOS_DE_DESPESA[tipo];
    if (!rotulo) return descricao;

    const descricaoJaCitaOTipo = descricao.toLocaleLowerCase('pt-BR').includes(rotulo.toLocaleLowerCase('pt-BR'));
    if (descricaoJaCitaOTipo) return descricao;

    return `${descricao} — ${rotulo}`;
}

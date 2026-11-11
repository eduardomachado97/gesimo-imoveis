// Mês efetivo a que uma despesa se refere: o campo "competencia", se informado, senão o mês da
// própria dataVencimento (fallback — cobre despesas antigas, criadas antes deste campo existir, e
// qualquer despesa de outro tipo que nunca precisou dessa distinção, ex. Condomínio/IPTU). Usado
// pelos dois recibos (locador e locatário) para achar "a despesa de ALUGUEL deste mês", já que
// vencimento e competência podem ser meses diferentes (ex.: aluguel usado em novembro, vencimento em
// dezembro — prática real da imobiliária).
export function mesDeCompetencia(despesa: { competencia?: Date | null; dataVencimento: Date }): string {
    const base = despesa.competencia ?? despesa.dataVencimento;
    // Seguro: "base" já vem de uma coluna @db.Date do Prisma (não de "new Date()" / agora), então não
    // há conversão de fuso envolvida aqui — só leitura do mesmo calendário gravado no banco.
    return new Date(base).toISOString().slice(0, 7);
}

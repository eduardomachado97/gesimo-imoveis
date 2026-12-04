interface EnderecoParaExibicao {
    rua: string;
    numero?: string | null;
    complemento?: string | null;
}

/**
 * Monta o endereço do imóvel na ordem "LOGRADOURO, NÚMERO - COMPLEMENTO" (ex.: "Rua X, 402 - APTO 106").
 * Centralizado aqui para recibos, informe e memória de cálculo nunca divergirem na ordem dos campos.
 */
export function formatarEnderecoDoImovel(endereco: EnderecoParaExibicao): string {
    const numero = endereco.numero || 'S/N';
    const complemento = endereco.complemento ? ` - ${endereco.complemento}` : '';

    return `${endereco.rua}, ${numero}${complemento}`;
}

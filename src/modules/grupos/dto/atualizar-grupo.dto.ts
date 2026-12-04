import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsObject, IsOptional } from 'class-validator';
import { CriarGrupoDto } from './criar-grupo.dto';

export type DecisaoDeContratoNaSaida = 'MANTER_CONTRATO' | 'ENCERRAR_CONTRATO';

//Nome e/ou composição. Quando "idsImoveis" é enviado, ele SUBSTITUI a lista atual do grupo
//(imóveis que não estão nele saem do grupo); quando omitido, a composição não muda.
export class AtualizarGrupoDto extends PartialType(CriarGrupoDto) {
    @ApiPropertyOptional({
        example: { '3': 'ENCERRAR_CONTRATO' },
        description:
            'O que fazer com o contrato ATIVO de cada imóvel que está saindo do grupo, por ID do imóvel: ' +
            'MANTER_CONTRATO (sai do grupo e continua alugado) ou ENCERRAR_CONTRATO (sai, o contrato é encerrado e o imóvel fica disponível). ' +
            'Sem a decisão de um imóvel com contrato ativo, a edição é recusada (409) listando quem precisa dela.',
    })
    @IsOptional()
    @IsObject()
    decisoesDeSaida?: Record<string, DecisaoDeContratoNaSaida>;

    @ApiPropertyOptional({ example: '2026-12-31', description: 'Data real do fim dos contratos encerrados nesta operação (padrão: hoje)' })
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    dataRescisao?: Date;
}

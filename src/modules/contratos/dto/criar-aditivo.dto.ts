import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDate, IsOptional } from 'class-validator';

// No multipart todo campo de texto chega como string: "true"/"false" precisa virar boolean de verdade.
// Ausente continua undefined (em edição, "não informado" significa "não alterar").
export const textoParaBooleano = ({ value }: { value: unknown }) =>
    value === undefined ? undefined : value === true || value === 'true';

// Corpo (campos de texto do multipart) de POST /contratos/:id/aditivos. O PDF viaja no campo "file".
export class CriarAditivoDto {
    @ApiProperty({ example: '2026-08-01', description: 'Primeiro dia de vigência do aditivo.' })
    @Type(() => Date)
    @IsDate()
    dataInicio: Date;

    @ApiProperty({ example: '2027-08-01', description: 'Último dia de vigência do aditivo (não pode ser anterior ao início).' })
    @Type(() => Date)
    @IsDate()
    dataFim: Date;

    @ApiPropertyOptional({
        description: 'Aditivo de prorrogação: o dataFim deste aditivo passa a ser o dataFim do contrato (vale a prorrogação mais recente cadastrada).',
        default: false,
    })
    @IsOptional()
    @Transform(textoParaBooleano)
    @IsBoolean()
    prorrogacao?: boolean;
}

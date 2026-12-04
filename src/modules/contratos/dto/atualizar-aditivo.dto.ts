import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDate, IsOptional } from 'class-validator';
import { textoParaBooleano } from './criar-aditivo.dto';

// Corpo (campos de texto do multipart) de PATCH /contratos/:id/aditivos/:idAditivo. Tudo é opcional:
// só o que for enviado muda. O PDF novo, se houver, viaja no campo "file" e substitui o anterior.
export class AtualizarAditivoDto {
    @ApiPropertyOptional({ example: '2026-08-01' })
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    dataInicio?: Date;

    @ApiPropertyOptional({ example: '2027-08-01' })
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    dataFim?: Date;

    @ApiPropertyOptional({ description: 'Marcar/desmarcar o aditivo como prorrogação do contrato.' })
    @IsOptional()
    @Transform(textoParaBooleano)
    @IsBoolean()
    prorrogacao?: boolean;
}

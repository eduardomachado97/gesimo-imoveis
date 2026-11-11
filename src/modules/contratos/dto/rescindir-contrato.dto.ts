import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsOptional } from 'class-validator';

// A data informada (ou a atual, se omitida — ver ContratosService.rescindir) vira a nova dataFim do
// contrato: ela passa a refletir quando a locação terminou DE FATO, não mais a data originalmente
// prevista no cadastro.
export class RescindirContratoDto {
    @ApiPropertyOptional({ example: '2026-11-10', description: 'Data em que a rescisão ocorre de fato. Default: hoje.' })
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    dataRescisao?: Date;
}

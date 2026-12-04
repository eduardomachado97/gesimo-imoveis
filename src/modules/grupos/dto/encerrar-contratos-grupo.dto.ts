import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsOptional } from 'class-validator';

export class EncerrarContratosGrupoDto {
    @ApiPropertyOptional({ example: '2026-12-31', description: 'Data real do fim dos contratos (padrão: hoje)' })
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    dataRescisao?: Date;
}

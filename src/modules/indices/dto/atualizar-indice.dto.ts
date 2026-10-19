import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsEnum, IsNumber, IsOptional } from 'class-validator';
import { OrigemIndice } from './criar-indice.dto';

// "tipo" não entra aqui de propósito: o tipo de um índice já cadastrado não muda na edição,
// só a data de referência e o valor (corrigir um erro de digitação, por exemplo).
export class AtualizarIndiceDto {
    @ApiProperty({ example: '2026-09-01' })
    @Type(() => Date)
    @IsDate()
    dataReferencia: Date;

    @ApiProperty({ example: 4.3518, description: 'Variação ACUMULADA dos últimos 12 meses, em percentual' })
    @IsNumber({ maxDecimalPlaces: 4 })
    valorAcumulado12Meses: number;

    @ApiPropertyOptional({ enum: OrigemIndice })
    @IsOptional()
    @IsEnum(OrigemIndice)
    origem?: OrigemIndice;
}

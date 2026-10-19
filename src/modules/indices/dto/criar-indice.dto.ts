import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsEnum, IsNumber, IsOptional } from 'class-validator';

export enum TipoIndice {
    IGPM = 'IGPM',
    IPCA = 'IPCA',
}

export enum OrigemIndice {
    MANUAL = 'MANUAL',
    API_BCB = 'API_BCB',
}

export class CriarIndiceDto {
    @ApiProperty({ enum: TipoIndice, example: 'IGPM' })
    @IsEnum(TipoIndice)
    tipo: TipoIndice;

    @ApiProperty({ example: '2026-09-01', description: 'Mês/ano de referência do acumulado (normalmente o mês mais recente já divulgado)' })
    @Type(() => Date)
    @IsDate()
    dataReferencia: Date;

    @ApiProperty({ example: 4.3518, description: 'Variação ACUMULADA dos últimos 12 meses, em percentual (4.3518 = 4,3518%)' })
    @IsNumber({ maxDecimalPlaces: 4 })
    valorAcumulado12Meses: number;

    @ApiPropertyOptional({ enum: OrigemIndice, default: 'MANUAL', description: 'Só para documentar se o valor foi digitado à mão ou veio da API do Banco Central' })
    @IsOptional()
    @IsEnum(OrigemIndice)
    origem?: OrigemIndice;
}

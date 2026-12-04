import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator';
import { tipo_despesa_enum } from '../../../generated/prisma';

//Correção de uma despesa já lançada (ex.: um erro de digitação na descrição). Todos os campos são
//opcionais: só o que vier é alterado. Numa despesa PAGA, valor, tipo e vencimento ficam travados
//(ver DespesasService.atualizarDados) — o caixa já foi movimentado com eles.
export class AtualizarDespesaDto {
    @ApiPropertyOptional({ example: 'ALUGUEL DEZEMBRO' })
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    descricao?: string;

    @ApiPropertyOptional({ example: 1500.0 })
    @IsOptional()
    @IsNumber()
    @IsPositive()
    valor?: number;

    @ApiPropertyOptional({ enum: tipo_despesa_enum })
    @IsOptional()
    @IsEnum(tipo_despesa_enum)
    tipo?: tipo_despesa_enum;

    @ApiPropertyOptional({ example: '2026-12-10' })
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    dataVencimento?: Date;

    @ApiPropertyOptional({ example: '2026-12-01', description: 'Mês de referência' })
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    competencia?: Date;

    @ApiPropertyOptional({ example: 3, nullable: true, description: 'Proprietário responsável (imóvel com vários donos): a despesa abate cheia só dele. Omitido/null = dividida pela posse.' })
    @IsOptional()
    @IsNumber()
    @IsPositive()
    idLocadorDestino?: number | null;
}

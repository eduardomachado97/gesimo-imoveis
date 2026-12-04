import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsDate, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator';
import { tipo_despesa_enum } from '../../../generated/prisma';

//Despesa COMUM a vários imóveis de um grupo (ex.: um "Rateio" que cada loja paga igual): lançada uma vez,
//o sistema cria uma despesa para cada imóvel escolhido, todas com o mesmo valor, no contrato que cobre cada um.
export class CriarDespesaGrupoDto {
    @ApiProperty({ example: 1, description: 'ID do grupo de imóveis' })
    @IsNumber()
    @IsPositive()
    idGrupo: number;

    @ApiPropertyOptional({
        type: [Number],
        example: [3, 4],
        description: 'Imóveis do grupo que recebem a despesa. Omitido = todos os imóveis do grupo.',
    })
    @IsOptional()
    @IsArray()
    @IsNumber({}, { each: true })
    idsImoveis?: number[];

    @ApiProperty({ example: 'Rateio do shopping' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    descricao: string;

    @ApiProperty({ example: 350.0, description: 'Valor que CADA imóvel paga (não é dividido entre eles)' })
    @IsNumber()
    @IsPositive()
    valor: number;

    @ApiProperty({ enum: tipo_despesa_enum, example: 'OUTRA' })
    @IsEnum(tipo_despesa_enum)
    tipo: tipo_despesa_enum;

    @ApiProperty({ example: '2026-12-10' })
    @Type(() => Date)
    @IsDate()
    dataVencimento: Date;

    @ApiPropertyOptional({ example: '2026-12-01', description: 'Mês de referência; omitido = mês do vencimento' })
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

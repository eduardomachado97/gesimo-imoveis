import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, MaxLength } from 'class-validator';
import { tipo_despesa_enum } from '../../../generated/prisma';

export class CriarDespesaDto {
    @ApiProperty({example: 1, description: 'ID do contrato de locação vinculado'})
    @IsNumber()
    @IsNotEmpty()
    idContratoLocacao: number;

    @ApiProperty({example: 'Conserto de infiltração no banheiro social', description: 'Descrição detalhada da despesa'})
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    descricao: string;

    @ApiProperty({example: 350.00, description: 'Valor da despesa'})
    @IsNumber()
    @IsPositive()
    @IsNotEmpty()
    valor: number;

    @ApiProperty({
        enum: tipo_despesa_enum,
        example: 'MANUTENCAO',
        description: 'Tipo de despesa conforme mapeamento do sistema'
    })
    @IsEnum(tipo_despesa_enum)
    @IsNotEmpty()
    tipo: tipo_despesa_enum;

    @ApiProperty({example: '2026-07-10', description: 'Data de vencimento do boleto/fatura'})
    @Type(() => Date)
    @IsDate()
    @IsNotEmpty()
    dataVencimento: Date;

    @ApiPropertyOptional({
        example: '2026-06-01',
        description:
            'Mês a que a despesa se refere (ex.: aluguel usado em junho, vencimento em julho). ' +
            'Se omitido, assume o mesmo mês de dataVencimento.',
    })
    @IsOptional()
    @Type(() => Date)
    @IsDate()
    competencia?: Date;

    @ApiPropertyOptional({
        example: 3,
        description:
            'Imóvel a que a despesa pertence. Só faz diferença num contrato COMPARTILHADO por vários imóveis ' +
            '(para saber de qual loja é); precisa ser um dos imóveis do contrato. Omitido = despesa do contrato inteiro.',
    })
    @IsOptional()
    @IsNumber()
    @IsPositive()
    idImovel?: number;

    @ApiPropertyOptional({ example: 3, nullable: true, description: 'Proprietário responsável (imóvel com vários donos): a despesa abate cheia só dele. Omitido/null = dividida pela posse.' })
    @IsOptional()
    @IsNumber()
    @IsPositive()
    idLocadorDestino?: number | null;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, Max, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { classificacao_enum, status_imovel_enum, tipologia_enum } from '../../../generated/prisma';

//Aqui eu represento cada "dono" de um imóvel (posse partilhada entre locadores)
export class ProprietarioImovelDto {
    @ApiProperty({example: 5, description: 'ID do Locador já cadastrado no microsserviço de Locadores'})
    @IsNumber()
    @IsPositive()
    idLocador: number;

    @ApiProperty({example: 50, description: 'Percentual de participação do locador na posse do imóvel (0.01 a 100)'})
    @IsNumber()
    @Min(0.01)
    @Max(100)
    percentualParticipacao: number;
}

//Criei essa classe auxiliar para validar o bloco de endereço que vem aninhado no JSON
class EnderecoDto {
    @ApiProperty({example: 'Rua das Abelhas'})
    @IsString()
    @IsNotEmpty()
    rua: string;

    @ApiPropertyOptional({example: '123A'})
    @IsString()
    @IsOptional()
    numero?: string;

    @ApiPropertyOptional({example: 'LOJA 1C', description: 'Complemento (apto, loja, bloco...). Nulo quando não há.', nullable: true})
    @IsString()
    @IsOptional()
    complemento?: string | null;

    @ApiProperty ({example: 'Centro'})
    @IsString()
    @IsNotEmpty()
    bairro: string;

    @ApiProperty({example: 'Rio de Janeiro'})
    @IsString()
    @IsNotEmpty()
    cidade: string;

    @ApiProperty({example: 'RJ', description: 'Sigla do Estado (UF)'})
    @IsString()
    @IsNotEmpty()
    estado: string;

    @ApiProperty({example: '20000-000'})
    @IsString()
    @IsNotEmpty()
    cep: string;
}

export class CriarImovelDto {
    // Listas em vez de um campo único: alguns imóveis têm mais de uma inscrição de IPTU/Bombeiro
    // (ex. lote desmembrado que a prefeitura ainda não unificou).
    @ApiPropertyOptional({type: [String], example: ['IPTU-999888'], description: 'Inscrições de IPTU vinculadas ao imóvel'})
    @IsOptional()
    @IsArray()
    @IsString({each: true})
    @IsNotEmpty({each: true})
    inscricoesIPTU?: string[];

    @ApiPropertyOptional({type: [String], example: ['BOMB-123'], description: 'Inscrições de Bombeiro vinculadas ao imóvel'})
    @IsOptional()
    @IsArray()
    @IsString({each: true})
    @IsNotEmpty({each: true})
    inscricoesBombeiro?: string[];

    @ApiPropertyOptional({example: '150m2'})
    @IsString()
    @IsOptional()
    metragem?: string;

    //Aqui utilizo o @IsEnum para garantir que o front-end só envie opções válidas do banco
    @ApiProperty({enum: classificacao_enum, example: 'RESIDENCIAL'})
    @IsEnum(classificacao_enum)
    classificacao: classificacao_enum;

    @ApiProperty({enum: tipologia_enum, example: 'CASA'})
    @IsEnum(tipologia_enum)
    tipologia: tipologia_enum;

    @ApiProperty({enum: status_imovel_enum, example: 'DISPONIVEL'})
    @IsEnum(status_imovel_enum)
    status: status_imovel_enum;

    //Aqui eu valido o objeto de endereço garantindo a criação em cascata (Nested Create)
    @ApiProperty({type: EnderecoDto})
    @ValidateNested()
    @Type(() => EnderecoDto)
    endereco: EnderecoDto;

    //Lista de locadores donos do imóvel (posse partilhada). Opcional: pode ser preenchida depois via atualização.
    @ApiPropertyOptional({type: [ProprietarioImovelDto], description: 'Locadores donos do imóvel e seus percentuais de participação'})
    @IsOptional()
    @IsArray()
    @ValidateNested({each: true})
    @Type(() => ProprietarioImovelDto)
    proprietarios?: ProprietarioImovelDto[];
}
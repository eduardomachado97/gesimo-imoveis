import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CriarGrupoDto {
    @ApiProperty({ example: 'Lojas Centro', description: 'Nome do grupo de imóveis' })
    @IsString()
    @IsNotEmpty()
    @MaxLength(150)
    nome: string;

    @ApiPropertyOptional({ example: [1, 2], description: 'IDs dos imóveis que compõem o grupo (opcional; pode ser vazio)' })
    @IsOptional()
    @IsArray()
    @ArrayUnique()
    @IsInt({ each: true })
    idsImoveis?: number[];
}

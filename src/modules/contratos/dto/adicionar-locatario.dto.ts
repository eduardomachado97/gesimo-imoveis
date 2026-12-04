import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsNumber } from 'class-validator';

export class AdicionarLocatarioDto {
    @ApiProperty({ example: 14, description: 'ID do locatário a vincular como co-locatário do contrato' })
    @IsNumber()
    @IsNotEmpty()
    idLocatario: number;
}

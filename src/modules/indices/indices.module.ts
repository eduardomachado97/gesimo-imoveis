import { Module } from '@nestjs/common';
import { HttpResilienteModule } from '../../common/http/http-resiliente.module';
import { IndicesController } from './controllers/indices.controller';
import { IndicesService } from './services/indices.service';

//HttpResilienteModule é necessário para IndicesService.buscarValorExterno (API pública do Banco
//Central) — mesmo padrão já usado em ImoveisModule para o ViaCEP. PrismaService vem do DatabaseModule,
//que é global.
@Module({
    imports: [HttpResilienteModule],
    controllers: [IndicesController],
    providers: [IndicesService],
    exports: [IndicesService],
})
export class IndicesModule {}
